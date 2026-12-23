import { createServer } from "node:http";
import type { Config } from "./config.ts";
import type { AuditStore } from "./audit.ts";
import type { Provider } from "./connections.ts";
import type { Upstream } from "./types.ts";
import { classify, scrub } from "./security.ts";
import { app, css, html } from "./dashboard-assets.ts";

export async function startDashboard(cfg: Config, audit: AuditStore, providers: Provider[], upstream: Upstream) {
  const server = createServer(async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { "content-type": type + "; charset=utf-8" }); res.end(body);
    };
    const hosts = ["127.0.0.1:" + cfg.dashboardPort, "localhost:" + cfg.dashboardPort];
    if (!hosts.includes(req.headers.host || "") ||
        (req.headers.origin && !hosts.some(h => req.headers.origin === "http://" + h))) {
      send(403, "text/plain", "Forbidden"); return;
    }
    if (req.method !== "GET") { send(405, "text/plain", "Method not allowed"); return; }
    try {
      if (req.url === "/") { send(200, "text/html", html); return; }
      if (req.url === "/style.css") { send(200, "text/css", css); return; }
      if (req.url === "/app.js") { send(200, "text/javascript", app); return; }
      if (req.url === "/api/overview") {
        const tools = (await upstream.listTools()).map(t => ({
          name: t.name, description: (t.description || "").slice(0, 600),
          provider: t.name.startsWith("github__") ? "github" : "ado",
          policy: classify(t) === "read" ? "read" : "restricted / action-dependent",
        }));
        send(200, "application/json", JSON.stringify(scrub({ providers: providers.map(p => p.health),
          storage: audit.storageStatus, tools, stats: audit.stats(), events: audit.recent(50, false) })));
        return;
      }
      send(404, "text/plain", "Not found");
    } catch { send(503, "text/plain", "Telemetry unavailable"); }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.dashboardPort, "127.0.0.1", () => resolve());
  });
  return server;
}
