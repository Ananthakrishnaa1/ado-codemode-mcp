import { createInterface } from "node:readline";
import { FixtureUpstream } from "../../src/fixture.ts";
const upstream = new FixtureUpstream();
createInterface({ input: process.stdin }).on("line", line => {
  void (async () => {
    const m = JSON.parse(line);
    if (m.id === undefined) return;
    let result: unknown;
    if (m.method === "initialize") result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } };
    else if (m.method === "tools/list") result = { tools: await upstream.listTools() };
    else if (m.method === "tools/call") result = { content: [{ type: "text", text: JSON.stringify(await upstream.call(m.params.name, m.params.arguments)) }] };
    else result = {};
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
  })().catch(() => {});
});
