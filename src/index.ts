import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createInterface } from "node:readline";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { config, type Config } from "./config.ts";
import { FederatedUpstream } from "./federation.ts";
import { providers } from "./connections.ts";
import { AuditStore } from "./audit.ts";
import { startDashboard } from "./dashboard.ts";
import { Server } from "./server.ts";
import { log, setLogSink } from "./security.ts";
import { closeWorkerRuntime } from "./sandbox.ts";

function equal(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
async function serveHttp(cfg: Config, server: Server) {
  const sessions = new Map<string, number>();
  const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, body?: unknown) => {
      res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    try {
      if (req.url !== "/mcp") { reply(404); return; }
      const host = req.headers.host || "";
      if (["127.0.0.1", "::1", "localhost"].includes(cfg.host) &&
          !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) { reply(403); return; }
      const origin = req.headers.origin;
      if (origin && !cfg.origins.includes(origin) && !["http://localhost:" + cfg.port,
        "http://127.0.0.1:" + cfg.port, "http://[::1]:" + cfg.port].includes(origin)) { reply(403); return; }
      if (cfg.bearer && !equal(req.headers.authorization || "", "Bearer " + cfg.bearer)) { reply(401); return; }
      const now = Date.now();
      for (const [id, time] of sessions) if (now - time > 30 * 60 * 1000) sessions.delete(id);
      const session = req.headers["mcp-session-id"];
      if (req.method === "DELETE") {
        if (typeof session !== "string" || !sessions.delete(session)) { reply(404); return; }
        reply(204); return;
      }
      if (req.method !== "POST") { res.setHeader("allow", "POST, DELETE"); reply(405); return; }
      if (!req.headers["content-type"]?.toLowerCase().startsWith("application/json")) { reply(415); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        const b = Buffer.from(chunk); size += b.length;
        if (size > Math.max(cfg.payload * 2, 1048576)) { reply(413); return; }
        chunks.push(b);
      }
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (message.method === "initialize" && !session) {
        if (sessions.size >= 100) { reply(503); return; }
        const id = randomUUID();
        const response = await server.handle(message);
        if (response && !response.error) { sessions.set(id, now); res.setHeader("mcp-session-id", id); }
        reply(200, response); return;
      }
      if (typeof session !== "string" || !sessions.has(session)) { reply(404); return; }
      sessions.set(session, now);
      const response = await server.handle(message);
      reply(response === undefined ? 202 : 200, response);
    } catch { if (!res.headersSent) reply(400, { error: "Invalid request" }); }
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(cfg.port, cfg.host, () => resolve());
  });
  log("http_listening", { host: cfg.host, port: cfg.port, path: "/mcp" });
  return http;
}
async function main() {
  const cfg = config();
  const audit = new AuditStore(cfg);
  await audit.open();
  setLogSink(entry => audit.record(entry));
  const [ado, github] = providers(cfg);
  const upstream = new FederatedUpstream(ado, github);
  let http: Awaited<ReturnType<typeof serveHttp>> | undefined;
  let dashboard: Awaited<ReturnType<typeof startDashboard>> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopping = false, checking = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    if (timer) clearInterval(timer);
    http?.close(); dashboard?.close();
    await closeWorkerRuntime();
    await upstream.close();
    setLogSink(); audit.close();
  };
  process.once("SIGINT", () => { void shutdown().finally(() => process.exit(0)); });
  process.once("SIGTERM", () => { void shutdown().finally(() => process.exit(0)); });
  try {
    if (cfg.dashboardEnabled) {
      dashboard = await startDashboard(cfg, audit, [ado, github], upstream);
      log("dashboard_listening", { host: "127.0.0.1", port: cfg.dashboardPort });
    }
    const check = async () => {
      await Promise.all([ado.check(), github.check()]);
    };
    await check();
    // Keep the dashboard available during an ADO outage and retry the connection.
    while (!stopping && !ado.available && ado.health.mode !== "unconfigured" && cfg.dashboardEnabled) {
      await delay(cfg.healthInterval);
      if (!stopping) await check();
    }
    if (!ado.available && ado.health.mode !== "unconfigured") throw new Error("ADO connection unavailable; see connection_check_failed logs");
    const tools = await upstream.listTools();
    const server = new Server(cfg, upstream, tools);
    timer = setInterval(() => {
      if (checking || stopping) return;
      checking = true;
      void check().then(async () => { if (!stopping) server.setTools(await upstream.listTools()); })
        .catch(() => log("health_check_failed")).finally(() => { checking = false; });
    }, cfg.healthInterval);
    timer.unref();
    if (cfg.transport === "http") http = await serveHttp(cfg, server);
    else {
      const lines = createInterface({ input: process.stdin });
      lines.on("line", line => {
        if (Buffer.byteLength(line) > Math.max(cfg.payload * 2, 1048576)) {
          log("request_too_large"); return;
        }
        void (async () => {
          let reply;
          try { reply = await server.handle(JSON.parse(line)); }
          catch { reply = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }; }
          if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
        })().catch(() => log("request_failed"));
      });
      lines.on("close", () => { void shutdown(); });
      log("stdio_ready", { mode: cfg.mode, tools: tools.length });
    }
  } catch (e) { await shutdown(); throw e; }
}
void main().catch(e => { log("startup_failed", { error: e instanceof Error ? e.message : String(e) }); process.exitCode = 1; });
