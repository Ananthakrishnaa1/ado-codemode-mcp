import type { Config } from "./config.ts";
import { McpUpstream } from "./upstream.ts";
import { type JsonObject, type Tool, type Upstream } from "./types.ts";

const githubTools: Tool[] = [
  { name: "search_code", description: "Search GitHub code", inputSchema: { type: "object",
    properties: { query: { type: "string" }, perPage: { type: "number" } }, required: ["query"] } },
  { name: "get_file_contents", description: "Read a GitHub file", inputSchema: { type: "object",
    properties: { owner: { type: "string" }, repo: { type: "string" }, path: { type: "string" }, ref: { type: "string" } },
    required: ["owner", "repo", "path"] } },
];
export class GithubFixture implements Upstream {
  async listTools() { return structuredClone(githubTools); }
  async call(name: string, args: JsonObject): Promise<unknown> {
    const path = "src/auth/refresh.ts";
    const content = "export function githubOnlyRefreshToken() {\n  return refreshStore.rotate();\n}";
    if (name === "search_code") {
      const query = String(args.query).split(/\s+/).filter(x => !x.includes(":")).join(" ").toLowerCase();
      const matches = (content + path).toLowerCase().includes(query) &&
        (!String(args.query).includes("repo:") || String(args.query).includes("repo:demo/gateway"));
      return { total_count: matches ? 1 : 0, items: matches ? [{ path, sha: "def456",
        repository: { full_name: "demo/gateway" }, html_url: "https://github.com/demo/gateway/blob/main/" + path }] : [] };
    }
    if (name === "get_file_contents" && args.path === path) return content;
    throw new Error("GitHub fixture file not found");
  }
  async close() {}
}

// ADO names remain unchanged. GitHub tools have an explicit namespace.
export class FederatedUpstream implements Upstream {
  private ado: Upstream;
  private github?: Upstream;
  constructor(ado: Upstream, github?: Upstream) { this.ado = ado; this.github = github; }
  async listTools() {
    const ado = await this.ado.listTools();
    const github = this.github ? (await this.github.listTools()).map(t => ({ ...t, name: "github__" + t.name,
      description: "[GitHub] " + (t.description || "") })) : [];
    return [...ado, ...github];
  }
  async call(name: string, args: JsonObject) {
    if (!name.startsWith("github__")) return this.ado.call(name, args);
    if (!this.github) throw new Error("GitHub is disabled");
    return this.github.call(name.slice("github__".length), args);
  }
  async close() { await Promise.allSettled([this.ado.close(), this.github?.close()]); }
}
export async function connectGithub(cfg: Config): Promise<Upstream | undefined> {
  if (cfg.githubMode === "off") return undefined;
  if (cfg.githubMode === "fixture") return new GithubFixture();
  const client = new McpUpstream({ ...cfg, command: cfg.githubCommand, args: cfg.githubArgs,
    upstreamUrl: cfg.githubUrl }, { github: true, bearer: cfg.githubToken });
  try { await client.connect(); return client; }
  catch (e) { await client.close(); throw e; }
}
