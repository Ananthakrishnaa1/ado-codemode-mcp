import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare, Request as WorkerRequest, Response as WorkerResponse } from "miniflare";
import type { HostMessage, RunnerMessage } from "./worker-protocol.ts";

// This process receives a restricted environment from the host. No ADO or
// GitHub credentials are needed to run the local Worker runtime.
if (process.report) process.report.excludeEnv = true;
const pending = new Map<string, { resolve: (value: unknown) => void; timer: NodeJS.Timeout }>();
let mf: Miniflare | undefined;
let key = "";
let stopping = false;
function send(message: RunnerMessage) {
  if (process.connected && process.send) process.send(message, () => {});
}
function json(value: unknown) {
  return new WorkerResponse(JSON.stringify(value), { headers: { "content-type": "application/json" } });
}
async function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.resolve({ ok: false, error: "Worker runtime stopped" });
  }
  pending.clear();
  await mf?.dispose().catch(() => {});
  process.exit(0);
}
process.on("disconnect", () => { void shutdown(); });
process.on("message", raw => {
  const message = raw as unknown as HostMessage;
  if (message.type === "shutdown") { void shutdown(); return; }
  if (message.type === "host_result") {
    const p = pending.get(message.id);
    if (p) {
      pending.delete(message.id);
      clearTimeout(p.timer);
      p.resolve(message.ok ? { ok: true, value: message.value } : { ok: false, error: message.error });
    }
    return;
  }
  if (message.type === "execute") {
    void (async () => {
      try {
        if (!mf || stopping) throw new Error("Worker runtime unavailable");
        const response = await mf.dispatchFetch("http://codemode.local/execute", {
          method: "POST", headers: { "content-type": "application/json", "x-access-key": key },
          body: JSON.stringify(message), signal: AbortSignal.timeout(message.timeout + 2000),
        });
        if (!response.ok) throw new Error("Worker runtime unavailable");
        const body = await response.text();
        if (Buffer.byteLength(body) > 2 * 1024 * 1024) throw new Error("Worker result exceeds limit");
        const snapshot = JSON.parse(body) as import("./worker-protocol.ts").Snapshot;
        send({ type: "result", id: message.id, snapshot });
      } catch {
        send({ type: "result", id: message.id, snapshot: { error: "Worker execution failed or timed out" } });
      }
    })();
  }
});

async function start() {
  const entry = fileURLToPath(new URL("./worker-runtime" + (import.meta.url.endsWith(".ts") ? ".ts" : ".js"), import.meta.url));
  const bundle = await build({ entryPoints: [entry], bundle: true, write: false, format: "esm",
    platform: "browser", target: "es2022", external: ["cloudflare:*", "node:*"] });
  key = randomBytes(32).toString("hex");
  // Miniflare 5 provides this adapter for existing v4 Worker bindings.
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-07-30",
    compatibilityFlags: ["nodejs_compat"], workerLoaders: { LOADER: {} },
    bindings: { ACCESS_KEY: key }, cf: false, telemetry: { enabled: false },
    log: new Log(LogLevel.NONE), logRequests: false,
    outboundService: async () => new WorkerResponse("Network disabled", { status: 403 }),
    serviceBindings: {
      HOST: async (request: WorkerRequest) => {
        try {
          const body = await request.text();
          if (Buffer.byteLength(body) > 1024 * 1024) throw new Error("Host request exceeds limit");
          const data = JSON.parse(body) as { id: string; call: unknown };
          const id = randomUUID();
          const result = await new Promise<unknown>(resolve => {
            const timer = setTimeout(() => {
              pending.delete(id);
              resolve({ ok: false, error: "Host call timed out" });
            }, 180000);
            timer.unref();
            pending.set(id, { resolve, timer });
            send({ type: "host_call", id, sessionId: data.id, call: data.call });
          });
          return json(result);
        } catch {
          return json({ ok: false, error: "Host bridge failed" });
        }
      },
    },
  }));
  await mf.ready;
  if (!stopping) send({ type: "ready" });
}
void start().catch(() => {
  send({ type: "startup_error" });
  void shutdown();
});
