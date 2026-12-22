import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { config } from "../src/config.ts";
import { AuditStore } from "../src/audit.ts";
import { Provider } from "../src/connections.ts";
import type { Upstream } from "../src/types.ts";

test("unconfigured defaults never create fixture connections", () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(ADO_|GITHUB_)/i.test(key)));
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { config } from './src/config.ts';
    import { providers } from './src/connections.ts';
    const cfg = config();
    const ps = providers(cfg);
    await Promise.all(ps.map(p => p.check()));
    console.log(JSON.stringify({ mode: cfg.mode, health: ps.map(p => p.health), tools: await Promise.all(ps.map(p => p.listTools())) }));
  `], { cwd: fileURLToPath(new URL("..", import.meta.url)), env, encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  const result = JSON.parse(child.stdout);
  assert.equal(result.mode, "live");
  assert.ok(result.health.every((h: any) => h.status === "disabled" && h.mode === "unconfigured"));
  assert.deepEqual(result.tools, [[], []]);
});

test("SQLite persists metadata only and prunes old rows", async () => {
  const dir = mkdtempSync(join(tmpdir(), "codemode-audit-test-"));
  const cfg = { ...config(), sqliteEnabled: true, sqlitePath: join(dir, "audit.sqlite"), maxLogRows: 100 };
  let store = new AuditStore(cfg);
  try {
    await store.open();
    for (let i = 0; i < 105; i++) store.record({ event: "upstream_call", time: new Date().toISOString(),
      name: i % 2 ? "github__search_code" : "search_code", durationMs: 5, ok: true,
      executionId: "12345678-1234-1234-1234-123456789abc", arguments: { token: "PRIVATE_VALUE" }, code: "PRIVATE_CODE" });
    store.close();
    store = new AuditStore(cfg); await store.open();
    const rows = store.recent(200);
    assert.equal(rows.length, 100);
    assert.equal(store.stats().calls, 100);
    assert.equal(rows[0].provider, "ado");
    assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_VALUE|PRIVATE_CODE/);
    assert.equal(rows[0].executionId, "12345678-1234-1234-1234-123456789abc");
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
test("provider retries transport failures and reports API probe failures without blocking other tools", async () => {
  let attempts = 0, probeFails = true;
  const client: Upstream = {
    async listTools() { return [{ name: "core_list_projects", inputSchema: { type: "object" } }]; },
    async call(name) { if (name === "core_list_projects" && probeFails) throw new Error("No project scope"); return {}; },
    async close() {},
  };
  const provider = new Provider("ado", "live", async () => {
    if (++attempts === 1) throw new Error("Offline");
    return client;
  });
  try {
    await provider.check();
    assert.equal(provider.health.status, "degraded");
    assert.equal(provider.available, false);
    await provider.check();
    assert.equal(provider.health.status, "degraded");
    assert.equal(provider.health.probe, "api");
    assert.equal(provider.available, true);
    assert.deepEqual(await provider.call("other_tool", {}), {});
    probeFails = false; await provider.check();
    assert.equal(provider.health.status, "connected");
  } finally { await provider.close(); }
});
test("dashboard serves live telemetry, assets and protects its origin", async () => {
  const a = createServer(), b = createServer();
  a.listen(0, "127.0.0.1"); b.listen(0, "127.0.0.1");
  await Promise.all([once(a, "listening"), once(b, "listening")]);
  const dashboardPort = (a.address() as any).port, mcpPort = (b.address() as any).port;
  await Promise.all([new Promise<void>(r => a.close(() => r())), new Promise<void>(r => b.close(() => r()))]);
  const child = spawn(process.execPath, ["src/dashboard-run.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "pipe",
    env: { ...process.env, ADO_MODE: "fixture", GITHUB_MODE: "fixture", DASHBOARD_ENABLED: "false",
      DASHBOARD_PORT: String(dashboardPort), SQLITE_PATH: ":memory:", SQLITE_ENABLED: "true",
      MCP_TRANSPORT: "stdio", MCP_HOST: "127.0.0.1", MCP_PORT: String(mcpPort), MCP_BEARER_TOKEN: "a".repeat(32) },
  });
  child.stdout.resume();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Startup timeout")), 10000);
      child.stderr.on("data", data => { if (String(data).includes("http_listening")) { clearTimeout(timer); resolve(); } });
      child.once("exit", () => { clearTimeout(timer); reject(new Error("Server exited")); });
    });
    const base = "http://127.0.0.1:" + dashboardPort;
    const page = await fetch(base);
    assert.match(await page.text(), /Workspace overview/);
    assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
    new Script(await (await fetch(base + "/app.js")).text());
    assert.equal((await fetch(base + "/api/overview", { headers: { origin: "https://evil.invalid" } })).status, 403);
    const mcp = "http://127.0.0.1:" + mcpPort + "/mcp";
    const post = (message: unknown, session = "") => fetch(mcp, { method: "POST", headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + "a".repeat(32),
      ...(session ? { "mcp-session-id": session } : {}),
    }, body: JSON.stringify(message) });
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    const session = init.headers.get("mcp-session-id")!;
    const call = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {
      name: "execute_code", arguments: { code: 'const hidden = "PRIVATE_CODE_MARKER"; return await ado.searchCode({query:"githubOnlyRefreshToken",repo:"gateway"});' },
    } }, session);
    assert.equal(call.status, 200);
    const overview = await (await fetch(base + "/api/overview")).json() as any;
    assert.equal(overview.storage, "sqlite");
    assert.ok(overview.providers.every((p: any) => p.status === "connected"));
    assert.ok(overview.tools.some((t: any) => t.name === "github__search_code"));
    assert.ok(overview.stats.calls >= 3);
    assert.ok(overview.events.some((e: any) => e.executionId));
    assert.doesNotMatch(JSON.stringify(overview), /PRIVATE_CODE_MARKER/);
  } finally { child.kill(); }
});
test("dashboard remains available when the ADO transport is offline", async () => {
  const reserve = createServer();
  reserve.listen(0, "127.0.0.1"); await once(reserve, "listening");
  const port = (reserve.address() as any).port;
  await new Promise<void>(resolve => reserve.close(() => resolve()));
  const child = spawn(process.execPath, ["src/index.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "pipe",
    env: { ...process.env, ADO_MODE: "live", ADO_UPSTREAM_URL: "", ADO_UPSTREAM_COMMAND: process.execPath,
      ADO_UPSTREAM_ARGS: '["--invalid-codemode-test-option"]', GITHUB_MODE: "off",
      DASHBOARD_ENABLED: "true", DASHBOARD_PORT: String(port), SQLITE_PATH: ":memory:", SQLITE_ENABLED: "true" },
  });
  child.stdout.resume();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Startup timeout")), 10000);
      child.stderr.on("data", data => { if (String(data).includes("connection_check_failed")) { clearTimeout(timer); resolve(); } });
      child.once("exit", () => { clearTimeout(timer); reject(new Error("Server exited")); });
    });
    const response = await fetch("http://127.0.0.1:" + port + "/api/overview");
    const data = await response.json() as any;
    assert.equal(data.providers[0].status, "degraded");
    assert.equal(data.providers[1].status, "disabled");
  } finally { child.kill(); }
});
