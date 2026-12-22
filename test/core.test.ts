import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.ts";
import { FixtureUpstream } from "../src/fixture.ts";
import { Adapter, replaceBlock, START, END } from "../src/adapter.ts";
import { execute } from "../src/sandbox.ts";
import { classify, capped, scrub } from "../src/security.ts";
import { describeTools, searchTools } from "../src/discovery.ts";
import { Server } from "../src/server.ts";
import { executeWithCodeMode } from "../src/cloudflare-codemode.ts";

async function setup(overrides = {}) {
  const cfg = { ...config(), mode: "fixture", project: "Demo", allowWrites: false, writeAllowlist: [], ...overrides };
  const upstream = new FixtureUpstream(), tools = await upstream.listTools();
  const run = (code: string, dryRun = false) => execute(code, dryRun, new Adapter(upstream, tools, cfg), cfg);
  return { cfg, upstream, tools, run };
}
test("lazy discovery and conservative classification", async () => {
  const { tools } = await setup();
  assert.equal(searchTools(tools, "search code")[0].name, "search_code");
  assert.match(describeTools(tools, ["search_code"])[0].signature!, /searchText/);
  assert.equal(classify(tools.find(t => t.name === "wit_work_item")!, { action: "get" }), "read");
  assert.equal(classify(tools.find(t => t.name === "wit_work_item")!, { action: "new_action" }), "write");
  assert.equal(classify({ name: "unknown", inputSchema: {}, annotations: { readOnlyHint: true } }), "write");
});
test("typed snippets, source citations, wiki and deduplicated partial bundles", async () => {
  const { run } = await setup();
  const r = await run(`
    const id: number = 42;
    console.log("reading");
    return await ado.bundleContext({workItemIds:[id,id,999], codeQueries:[{query:"sessionStore"}],
      wikiPaths:[{wikiId:"docs",path:"/Architecture/Sessions"}]});
  `);
  assert.equal(r.ok, true);
  const result = r.result as any;
  assert.equal(result.sources.length, 3);
  assert.equal(result.errors.length, 1);
  assert.equal(result.sources[0].data.acceptanceCriteria.includes("401"), true);
  assert.equal(result.sources[1].data.results[0].excerpt[0].line, 1);
  assert.equal(result.sources[2].data.lines[0].text, "# Sessions");
  assert.deepEqual(r.logs, ["reading"]);
});
test("sandbox has no host globals and stops runaway code", async () => {
  const { run } = await setup({ timeout: 700 });
  const r = await run('return [typeof process, typeof require, typeof fetch, typeof Buffer, typeof globalThis.module];');
  assert.deepEqual(r.result, ["undefined", "undefined", "undefined", "undefined", "undefined"]);
  const escape = await run('return (() => { try { return Function("return process")(); } catch { return "blocked"; } })();');
  assert.equal(escape.result, "blocked");
  const timeout = await run("while (true) {}");
  assert.equal(timeout.ok, false);
  assert.match(JSON.stringify(timeout.errors), /timeout|timed out/i);
});
test("dry-run, write authorization, idempotence and revision checks", async () => {
  const { run, upstream, cfg } = await setup();
  const code = 'return await ado.updateTaskDescription({id:42,context:"Evidence <safe>"});';
  const preview = await run(code, true);
  assert.equal(preview.ok, true);
  assert.equal(preview.mutated, false);
  assert.equal((preview.result as any).changed, true);
  assert.equal((await run(code)).ok, false);
  cfg.allowWrites = true;
  assert.equal((await run(code)).mutated, true);
  const again = await run(code);
  assert.equal(again.mutated, false);
  assert.equal((again.result as any).changed, false);
  const item = await upstream.call("wit_work_item", { action: "get", id: 42 }) as any;
  assert.match(item.fields["System.Description"], /Reject expired sessions/);
  assert.match(item.fields["System.Description"], /&lt;safe&gt;/);
  const conflict = await run('return await ado.updateTaskDescription({id:42,context:"new",expectedRevision:3});');
  assert.equal(conflict.ok, false);
  assert.throws(() => replaceBlock(START + "broken", "x"), /Malformed/);
  assert.throws(() => replaceBlock(START + END + START + END, "x"), /Malformed/);
});
test("raw writes are blocked or previewed and never bypass the policy", async () => {
  const { run } = await setup();
  const code = 'return await ado.call("wit_work_item_write",{action:"update",id:42,updates:[]});';
  assert.equal((await run(code)).ok, false);
  const preview = await run(code, true);
  assert.equal((preview.result as any).preview, true);
  assert.equal(preview.mutated, false);
  assert.equal((await run('return await ado.call("wit_work_item",{action:"update"});')).ok, false);
});
test("Cloudflare MCP wrapper routes raw calls through the local policy", async () => {
  const { cfg, upstream, tools } = await setup();
  const run = (code: string, dryRun = false) =>
    executeWithCodeMode(code, dryRun, new Adapter(upstream, tools, cfg), cfg);
  const read = await run('return await ado.call("wit_work_item", {action:"get", id:42});');
  assert.equal(read.ok, true);
  assert.equal((read.result as any).id, 42);
  const write = 'return await ado.call("wit_work_item_write", {action:"update", id:42, updates:[]});';
  const preview = await run(write, true);
  assert.equal((preview.result as any).preview, true);
  assert.equal(preview.mutated, false);
  assert.equal((await run(write)).ok, false);
});

test("caps, redaction, workflow shapes and MCP tool surface", async () => {
  const { run, cfg, upstream, tools } = await setup({ output: 2048 });
  const r = await run('return "x".repeat(100000);');
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= 2048);
  assert.equal((capped("x".repeat(5000), 1024) as any).truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(capped("x".repeat(5000), 122))) <= 122);
  assert.equal((scrub({ password: "value" }) as any).password, "[REDACTED]");
  const brief = await run('return [ado.featureBrief({steps:["test"]}),ado.riskAnalysis({confidence:"low"})];');
  assert.deepEqual((brief.result as any)[0].implementationSteps, ["test"]);
  const server = new Server(cfg, upstream, tools);
  const list = await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }) as any;
  assert.deepEqual(list.result.tools.map((t: any) => t.name), ["search_tools", "describe_tool", "execute_code"]);
});
