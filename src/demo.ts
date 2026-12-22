import { config } from "./config.ts";
import { FixtureUpstream } from "./fixture.ts";
import { FederatedUpstream, GithubFixture } from "./federation.ts";
import { Adapter } from "./adapter.ts";
import { execute } from "./sandbox.ts";

// This command always uses the in-memory fixture, even if live settings exist.
process.env.ADO_MODE = "fixture";
process.env.ADO_PROJECT = "Demo";
process.env.GITHUB_MODE = "fixture";
process.env.GITHUB_ORG = "demo";
process.env.GITHUB_REPO_MAP = "{}";
const cfg = { ...config(), allowWrites: true, writeAllowlist: [] };
const upstream = new FederatedUpstream(new FixtureUpstream(), new GithubFixture());
const tools = await upstream.listTools();
const run = (code: string, dryRun = false) => execute(code, dryRun, new Adapter(upstream, tools, cfg), cfg);
const examples = [
  ["Context", 'return await ado.bundleContext({workItemIds:[42],codeQueries:[{query:"sessionStore"}],wikiPaths:[{wikiId:"docs",path:"/Architecture/Sessions"}]});', false],
  ["GitHub fallback", 'return await ado.searchCode({query:"githubOnlyRefreshToken",repo:"gateway"});', false],
  ["Brief and risk", 'return {brief:ado.featureBrief({repos:["gateway/src/auth/session.ts"],steps:["Check expiry","Test 401"],evidence:[{source:"work item",location:"42"}]}),risk:ado.riskAnalysis({blastRadius:["gateway"],risks:[{category:"rollout",detail:"Unexpected 401"}],mitigations:["Monitor failures"],confidence:"medium"})};', false],
  ["Update preview", 'return await ado.updateTaskDescription({id:42,context:"See gateway/src/auth/session.ts and /Architecture/Sessions."});', true],
  ["Apply to fixture", 'return await ado.updateTaskDescription({id:42,context:"See gateway/src/auth/session.ts and /Architecture/Sessions."});', false],
] as const;
for (const [name, code, dryRun] of examples) {
  const result = await run(code, dryRun);
  console.log(name + "\n" + JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
