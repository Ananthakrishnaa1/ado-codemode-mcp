import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.ts";
import { FixtureUpstream } from "../src/fixture.ts";
import { FederatedUpstream, GithubFixture } from "../src/federation.ts";
import { Adapter } from "../src/adapter.ts";
import { execute } from "../src/sandbox.ts";
import { unwrap } from "../src/upstream.ts";
import { connectGithub } from "../src/federation.ts";
import { createServer } from "node:http";
import { once } from "node:events";

async function setup(ado = new FixtureUpstream()) {
  const cfg = { ...config(), githubOrg: "demo", githubRepoMap: { gateway: "demo/gateway" },
    allowWrites: true, writeAllowlist: ["github__create_file"] };
  const upstream = new FederatedUpstream(ado, new GithubFixture());
  const tools = await upstream.listTools();
  const run = (code: string) => execute(code, false, new Adapter(upstream, tools, cfg), cfg);
  return { run, tools };
}
test("auto search prefers ADO and falls back to GitHub with cited excerpts", async () => {
  const { run, tools } = await setup();
  assert.ok(tools.some(t => t.name === "github__search_code"));
  const ado = await run('return await ado.searchCode({query:"sessionStore"});');
  assert.equal((ado.result as any).source, "ado");
  const github = await run('return await ado.searchCode({query:"githubOnlyRefreshToken",repo:"gateway"});');
  assert.equal(github.ok, true);
  const result = github.result as any;
  assert.equal(result.source, "github");
  assert.equal(result.fallbackFrom, "ado");
  assert.equal(result.results[0].repository, "demo/gateway");
  assert.equal(result.results[0].excerpt[0].line, 1);
});
test("explicit sources and GitHub read-only policy", async () => {
  const { run } = await setup();
  const ado = await run('return await ado.searchCode({query:"githubOnlyRefreshToken",source:"ado"});');
  assert.equal((ado.result as any).results.length, 0);
  const github = await run('return await ado.searchCode({query:"githubOnlyRefreshToken",source:"github",branch:"main"});');
  assert.equal((github.result as any).source, "github");
  assert.match((github.result as any).warning, /default branch/);
  const invalid = await run('return await ado.searchCode({query:"x",source:"invalid"});');
  assert.equal(invalid.ok, false);
});
test("GitHub embedded file resources retain their text", () => {
  assert.equal(unwrap({ content: [{ type: "text", text: "Downloaded file" },
    { type: "resource", resource: { uri: "github://file", text: "export const x = 1;" } }] }), "export const x = 1;");
});
test("GitHub live transport sends its own credential and read-only header", async () => {
  const fixture = new GithubFixture();
  const http = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer github-test-token");
    assert.equal(req.headers["x-mcp-readonly"], "true");
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const m = JSON.parse(Buffer.concat(chunks).toString());
    if (m.id === undefined) { res.writeHead(202); res.end(); return; }
    const result = m.method === "initialize" ? { protocolVersion: "2025-06-18" } :
      m.method === "tools/list" ? { tools: await fixture.listTools() } :
      { content: [{ type: "text", text: JSON.stringify(await fixture.call(m.params.name, m.params.arguments)) }] };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  });
  http.listen(0, "127.0.0.1"); await once(http, "listening");
  const port = (http.address() as any).port;
  let github;
  try {
    const cfg = { ...config(), githubMode: "live", githubUrl: "http://127.0.0.1:" + port + "/mcp",
      githubCommand: "", githubToken: "github-test-token", githubOrg: "demo" };
    github = await connectGithub(cfg);
    assert.ok(github);
    assert.ok((await github.listTools()).some(t => t.name === "search_code"));
    const result = await github.call("search_code", { query: "githubOnlyRefreshToken org:demo" }) as any;
    assert.equal(result.total_count, 1);
  } finally {
    await github?.close();
    http.closeAllConnections();
    await new Promise<void>(resolve => http.close(() => resolve()));
  }
});
test("GitHub writes remain blocked even when allowlisted", async () => {
  const cfg = { ...config(), allowWrites: true, writeAllowlist: ["github__create_file"] };
  const upstream = new FederatedUpstream(new FixtureUpstream(), new GithubFixture());
  const tools = [...await upstream.listTools(), { name: "github__create_file", inputSchema: {} }];
  const result = await execute('return await ado.call("github__create_file",{});', false,
    new Adapter(upstream, tools, cfg), cfg);
  assert.equal(result.ok, false);
  assert.equal(result.mutated, false);
  assert.match(JSON.stringify(result.errors), /GitHub writes are disabled/);
});
test("ADO failures are surfaced instead of silently falling back", async () => {
  class FailingAdo extends FixtureUpstream {
    override async call(name: string, args: Record<string, unknown>) {
      if (name === "search_code") throw new Error("ADO authorization failed");
      return super.call(name, args);
    }
  }
  const { run } = await setup(new FailingAdo());
  const result = await run('return await ado.searchCode({query:"githubOnlyRefreshToken"});');
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(result.errors), /authorization failed/);
});
