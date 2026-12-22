import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { config } from "../src/config.ts";
import { McpUpstream } from "../src/upstream.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
test("stdio proxy connects to a configurable upstream MCP process", async () => {
  const cfg = { ...config(), mode: "live", command: process.execPath,
    args: [fileURLToPath(new URL("./helpers/fake-upstream.ts", import.meta.url))], upstreamUrl: "" };
  const client = new McpUpstream(cfg);
  try {
    await client.connect();
    assert.ok((await client.listTools()).some(t => t.name === "search_code"));
    const item = await client.call("wit_work_item", { action: "get", id: 42 }) as any;
    assert.equal(item.id, 42);
  } finally { await client.close(); }
});
test("upstream HTTP supports JSON and open event streams", async () => {
  const http = createServer(async (req, res) => {
    if (req.method === "DELETE") { res.writeHead(204); res.end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const m = JSON.parse(Buffer.concat(chunks).toString());
    if (m.id === undefined) { res.writeHead(202); res.end(); return; }
    const result = m.method === "initialize"
      ? { protocolVersion: "2025-06-18", capabilities: { tools: {} } }
      : m.method === "tools/list" ? { tools: [{ name: "search_code", inputSchema: { type: "object" } }] }
      : { content: [{ type: "text", text: '{"results":[]}' }] };
    const body = JSON.stringify({ jsonrpc: "2.0", id: m.id, result });
    if (m.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "fixture-session" }); res.end(body);
    } else {
      assert.equal(req.headers["mcp-session-id"], "fixture-session");
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: message\ndata: " + body + "\n\n");
      // Keep the stream open until the client cancels it.
    }
  });
  http.listen(0, "127.0.0.1"); await once(http, "listening");
  const port = (http.address() as any).port;
  const client = new McpUpstream({ ...config(), upstreamUrl: "http://127.0.0.1:" + port + "/mcp" });
  try {
    await client.connect();
    assert.equal((await client.listTools())[0].name, "search_code");
    assert.deepEqual(await client.call("search_code", {}), { results: [] });
  } finally {
    await client.close(); http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
  }
});
test("MCP stdio endpoint serves the minimal surface and executes code", async () => {
  const child = spawn(process.execPath, ["src/index.ts"], { cwd: root,
    env: { ...process.env, ADO_MODE: "fixture", GITHUB_MODE: "fixture", DASHBOARD_ENABLED: "false",
      SQLITE_PATH: ":memory:", MCP_TRANSPORT: "stdio", ADO_PROJECT: "Demo" }, stdio: "pipe" });
  child.stderr.resume();
  const pending = new Map<number, (v: any) => void>();
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => { const m = JSON.parse(line); pending.get(m.id)?.(m); pending.delete(m.id); });
  const rpc = (id: number, method: string, params = {}) => new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("RPC timeout")); }, 10000);
    pending.set(id, v => { clearTimeout(timer); resolve(v); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  try {
    const init = await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(init.result.serverInfo.name, "ado-codemode-mcp");
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    assert.equal((await rpc(2, "tools/list")).result.tools.length, 3);
    const response = await rpc(3, "tools/call", { name: "execute_code", arguments: { code: "return await ado.getWorkItemContext({id:42});" } });
    assert.equal(JSON.parse(response.result.content[0].text).result.id, 42);
  } finally { child.stdin.end(); child.kill(); lines.close(); }
});
test("streamable HTTP endpoint checks sessions and origin", async () => {
  const reserve = createServer();
  reserve.listen(0, "127.0.0.1"); await once(reserve, "listening");
  const port = (reserve.address() as any).port;
  await new Promise<void>(resolve => reserve.close(() => resolve()));
  const child = spawn(process.execPath, ["src/index.ts"], { cwd: root,
    env: { ...process.env, ADO_MODE: "fixture", GITHUB_MODE: "fixture", DASHBOARD_ENABLED: "false", SQLITE_PATH: ":memory:", MCP_TRANSPORT: "http", MCP_HOST: "127.0.0.1",
      MCP_PORT: String(port), MCP_BEARER_TOKEN: "test-secret" }, stdio: "pipe" });
  child.stdout.resume();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Startup timeout")), 10000);
      child.stderr.on("data", data => { if (String(data).includes("http_listening")) { clearTimeout(timer); resolve(); } });
      child.once("exit", () => { clearTimeout(timer); reject(new Error("Server exited")); });
    });
    const url = "http://127.0.0.1:" + port + "/mcp";
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer test-secret" };
    const post = (body: unknown, extra = {}) => fetch(url, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) });
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    const session = init.headers.get("mcp-session-id")!;
    assert.ok(session);
    assert.equal((await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).status, 404);
    assert.equal((await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-session-id": session, origin: "https://evil.invalid" })).status, 403);
    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-session-id": session });
    assert.equal((await list.json() as any).result.tools.length, 3);
    assert.equal((await fetch(url, { method: "DELETE", headers: { ...headers, "mcp-session-id": session } })).status, 204);
  } finally { child.kill(); }
});
