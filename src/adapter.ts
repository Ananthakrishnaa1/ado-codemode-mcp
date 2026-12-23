import type { Config } from "./config.ts";
import { randomUUID } from "node:crypto";
import { capped, classify, log, mayWrite, safeAction, scrub } from "./security.ts";
import { ToolGovernance } from "./governance.ts";
import { integer, object, string, type JsonObject, type Tool, type Upstream } from "./types.ts";

export const START = "<!-- agent-repo-context:start -->";
export const END = "<!-- agent-repo-context:end -->";
function compactSearch(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const data = value as JsonObject;
  if (!Array.isArray(data.results)) return value;
  return { count: data.count, warning: "Untrusted source excerpts", results: data.results.slice(0, 20).map(raw => {
    const hit = object(raw);
    const content = typeof hit.content === "string" ? hit.content : "";
    const lines = content.split(/\r?\n/);
    const matches = hit.matches && typeof hit.matches === "object" ? hit.matches as JsonObject : {};
    const spans = Array.isArray(matches.content) ? matches.content : [];
    const offset = spans[0] && typeof spans[0] === "object" ? Number((spans[0] as JsonObject).charOffset || 0) : 0;
    const matchLine = content.slice(0, Math.max(0, offset)).split("\n").length - 1;
    const start = Math.max(0, matchLine - 5), end = Math.min(lines.length, start + 40);
    return { path: hit.path || hit.fileName, repository: hit.repository, project: hit.project,
      versions: hit.versions || hit.branch, ...(content ? { excerpt: lines.slice(start, end).map((text, i) =>
        ({ line: start + i + 1, text: text.slice(0, 1000) })) } : { matches: hit.matches, lines: hit.lines }) };
  }) };
}
export function replaceBlock(description: string, text: string): { after: string; beforeBlock: string; afterBlock: string } {
  if (text.includes(START) || text.includes(END)) throw new Error("Context contains reserved markers");
  const a = description.indexOf(START), b = description.indexOf(END);
  if ((a < 0) !== (b < 0) || (a >= 0 && (b < a || description.indexOf(START, a + START.length) >= 0 ||
      description.indexOf(END, b + END.length) >= 0))) throw new Error("Malformed or duplicate context markers");
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, "<br>\n");
  const afterBlock = START + "\n" + escaped + "\n" + END;
  const beforeBlock = a < 0 ? "" : description.slice(a, b + END.length);
  const after = a < 0 ? description + (description ? "\n" : "") + afterBlock
    : description.slice(0, a) + afterBlock + description.slice(b + END.length);
  return { after, beforeBlock, afterBlock };
}

export class Adapter {
  readonly executionId = randomUUID();
  private upstream: Upstream;
  private cfg: Config;
  private governance: ToolGovernance;
  readonly tools: Map<string, Tool>;
  calls = 0;
  mutated = false;
  private active = true;
  cancel() { this.active = false; }
  constructor(upstream: Upstream, tools: Tool[], cfg: Config, governance = new ToolGovernance(cfg.governancePolicyPath)) {
    this.upstream = upstream; this.tools = new Map(tools.map(t => [t.name, t])); this.cfg = cfg;
    this.governance = governance;
  }
  private find(...names: string[]): Tool {
    for (const n of names) { const t = this.tools.get(n); if (t) return t; }
    throw new Error("Upstream tool unavailable: " + names.join(" or "));
  }
  private project(): JsonObject { return this.cfg.project ? { project: this.cfg.project } : {}; }
  private async invoke(name: string, args: JsonObject, dryRun: boolean, internal = false): Promise<unknown> {
    if (!this.active) throw new Error("Execution cancelled");
    const tool = this.find(name);
    if (Buffer.byteLength(JSON.stringify(args)) > this.cfg.payload) throw new Error("Tool arguments exceed limit");
    const kind = classify(tool, args);
    const writeEnabled = this.cfg.allowWrites && !name.startsWith("github__") && (internal || mayWrite(this.cfg, name));
    const action = typeof args.action === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(args.action) ? args.action : null;
    const decision = Object.hasOwn(args, "action") && !action ? { allowed: false, rule: "invalid-action" } : this.governance.evaluate({
      kind, provider: name.startsWith("github__") ? "github" : "ado", tool: name,
      action, operation: internal ? "task-description-update" : "tool-call", dryRun, writeEnabled,
    });
    const status = decision.allowed ? (kind === "write" && dryRun ? "preview" : "allow") : "deny";
    log("policy_decision", { name, kind, action: safeAction(args.action), executionId: this.executionId,
      status, policyRule: decision.rule, dryRun, ok: decision.allowed });
    if (!decision.allowed) {
      if (kind === "write" && name.startsWith("github__") && !dryRun) throw new Error("GitHub writes are disabled");
      throw new Error((kind === "write" ? "Write blocked: " : "Policy blocked: ") + name + " (" + decision.rule + ")");
    }
    if (kind === "write" && dryRun) return { preview: true, tool: name,
      diff: { before: null, after: scrub(args), note: "Proposed arguments. Current state was not fetched." }, mutated: false };
    if (kind === "write" && name.startsWith("github__")) throw new Error("GitHub writes are disabled");
    if (kind === "write" && !internal && !mayWrite(this.cfg, name)) throw new Error("Write blocked: " + name);
    if (this.calls >= this.cfg.maxCalls) throw new Error("Tool call limit exceeded");
    this.calls++;
    const started = Date.now();
    if (kind === "write") this.mutated = true; // A failed response can still mean a committed write.
    try {
      const value = await this.upstream.call(name, args);
      log("upstream_call", { name, kind, action: safeAction(args.action), executionId: this.executionId, durationMs: Date.now() - started, ok: true });
      return value;
    } catch (e) {
      log("upstream_call", { name, kind, action: safeAction(args.action), executionId: this.executionId, durationMs: Date.now() - started, ok: false });
      throw e;
    }
  }
  private async read(name: string, args: JsonObject): Promise<unknown> {
    const t = this.find(name);
    if (classify(t, args) !== "read") throw new Error("Helper cannot invoke a write");
    return this.invoke(name, args, false);
  }
  async dispatch(request: unknown, dryRun: boolean): Promise<unknown> {
    const r = object(request);
    if (Buffer.byteLength(JSON.stringify(r)) > this.cfg.payload) throw new Error("Sandbox request exceeds size limit");
    let value: unknown;
    if (r.op === "call") {
      value = await this.invoke(string(r.name, "tool name"), object(r.args), dryRun);
    } else if (r.op === "batchFailure") {
      const count = integer(object(r.args).count, "failure count");
      log("partial_batch_failure", { count, executionId: this.executionId });
      value = null;
    } else if (r.op === "searchCode") {
      const a = object(r.args);
      value = await this.searchCode(a);
    } else if (r.op === "workItem") {
      const a = object(r.args), id = integer(a.id, "id");
      const item = await this.getItem(id, a.includeRelations !== false);
      const fields = (item.fields || {}) as JsonObject;
      const project = this.cfg.project || String(fields["System.TeamProject"] || "");
      let comments: unknown;
      let commentError: string | undefined;
      if (a.includeComments !== false) {
        try {
          if (this.tools.has("wit_work_item")) comments = await this.read("wit_work_item",
            { action: "list_comments", workItemId: id, ...(project ? { project } : {}), top: 50 });
          else comments = await this.read(this.find("wit_list_work_item_comments").name,
            { id, ...(project ? { project } : {}) });
        } catch (e) { commentError = String(e instanceof Error ? e.message : e); }
      }
      value = { id, rev: item.rev, url: item.url, title: fields["System.Title"],
        description: fields["System.Description"], acceptanceCriteria: fields["Microsoft.VSTS.Common.AcceptanceCriteria"],
        fields, ...(a.includeRelations === false ? {} : { relations: item.relations || [] }),
        ...(comments === undefined ? {} : { comments }), ...(commentError ? { commentError } : {}) };
    } else if (r.op === "wiki") {
      const a = object(r.args), wikiIdentifier = string(a.wikiId, "wikiId"), path = string(a.path, "path");
      if (!this.cfg.project) throw new Error("Set ADO_PROJECT for wiki helpers");
      const args = { wikiIdentifier, path, ...this.project() };
      const content = this.tools.has("wiki")
        ? await this.read("wiki", { ...args, action: "get_page_content" })
        : await this.read(this.find("wiki_get_page_content").name, args);
      const raw = typeof content === "string" ? content :
        content && typeof content === "object" && typeof (content as JsonObject).content === "string"
          ? (content as JsonObject).content as string : "";
      const lines = raw.split(/\r?\n/);
      value = raw ? { wikiId: wikiIdentifier, path, lines: lines.slice(0, 100).map((text, i) =>
        ({ line: i + 1, text: text.slice(0, 1000) })), truncated: lines.length > 100 } : content;
      if (a.includeSubpages) {
        try {
          const pages = this.tools.has("wiki") ? await this.read("wiki", { ...args, action: "get_page", recursionLevel: "OneLevel" })
            : await this.read(this.find("wiki_get_page").name, { ...args, recursionLevel: "OneLevel" });
          value = { content: value, pages };
        } catch (e) { value = { content: value, subpageError: String(e instanceof Error ? e.message : e) }; }
      }
    } else if (r.op === "updateTask") {
      const a = object(r.args), id = integer(a.id, "id"), text = string(a.context, "context");
      const item = await this.getItem(id, false);
      const fields = (item.fields || {}) as JsonObject;
      const rev = integer(item.rev, "work item revision");
      if (a.expectedRevision !== undefined && a.expectedRevision !== rev) throw new Error("Work item revision changed");
      const description = String(fields["System.Description"] || "");
      const diff = replaceBlock(description, text);
      const preview = { id, revision: rev, changed: diff.after !== description,
        diff: { before: diff.beforeBlock, after: diff.afterBlock }, mutated: false };
      if (dryRun || !preview.changed) return { ...preview, dryRun };
      if (!this.cfg.allowWrites) throw new Error("Writes disabled; set ADO_ALLOW_WRITES=true");
      // Only the modern patch tool provides an atomic revision test. Fail closed otherwise.
      const tool = this.find("wit_work_item_write");
      await this.invoke(tool.name, { action: "update", id, ...this.project(), updates: [
        { op: "test", path: "/rev", value: rev },
        { op: "add", path: "/fields/System.Description", value: diff.after },
      ] }, false, true);
      return { ...preview, mutated: true, dryRun: false };
    } else throw new Error("Unknown sandbox operation");
    // Return bounded, redacted data before it enters the guest.
    return capped(value, this.cfg.payload);
  }
  private async searchCode(a: JsonObject): Promise<unknown> {
    const query = string(a.query, "query");
    const source = a.source || "auto";
    if (typeof source !== "string" || !["auto", "ado", "github"].includes(source)) throw new Error("Invalid code search source");
    const top = a.top === undefined ? 10 : Math.min(integer(a.top, "top"), 100);
    if (source === "github") return this.searchGithub(a, query, top);
    if (source === "auto" && !this.tools.has("search_code") && this.tools.has("github__search_code"))
      return { ...object(await this.searchGithub(a, query, top)), fallbackFrom: "ado_search_unavailable" };
    const filters: JsonObject = {};
    if (a.repo) filters.Repository = [string(a.repo, "repo")];
    if (a.path) filters.Path = [string(a.path, "path")];
    if (a.branch) filters.Branch = [string(a.branch, "branch")];
    const props = (this.find("search_code").inputSchema.properties || {}) as JsonObject;
    const projectKey = Object.hasOwn(props, "projectId") ? "projectId" : "project";
    const projectSchema = props[projectKey] as JsonObject | undefined;
    const projectValue = projectKey === "projectId" || projectSchema?.type === "string" ? this.cfg.project : [this.cfg.project];
    const result = await this.read("search_code", { searchText: query,
      ...(this.cfg.project ? { [projectKey]: projectValue } : {}), filters, top,
      ...(Object.hasOwn(props, "includeContent") ? { includeContent: true } : {}),
      ...(Object.hasOwn(props, "includeSnippet") ? { includeSnippet: true } : {}) });
    const data = result as JsonObject | null;
    const empty = Array.isArray(result) ? result.length === 0 :
      !!data && typeof data === "object" && (Array.isArray(data.results) ? data.results.length === 0 : data.count === 0);
    if (source === "auto" && empty && this.tools.has("github__search_code")) {
      const fallback = await this.searchGithub(a, query, top);
      return { ...object(fallback), fallbackFrom: "ado" };
    }
    const compact = compactSearch(result);
    return compact && typeof compact === "object" && !Array.isArray(compact)
      ? { ...(compact as JsonObject), source: "ado" } : { source: "ado", data: compact };
  }
  private async searchGithub(a: JsonObject, query: string, top: number): Promise<unknown> {
    this.find("github__search_code");
    const repo = a.repo ? string(a.repo, "repo") : "";
    const fullRepo = repo ? (this.cfg.githubRepoMap[repo] || (repo.includes("/") ? repo :
      this.cfg.githubOrg ? this.cfg.githubOrg + "/" + repo : "")) : "";
    if (repo && !/^[\w.-]+\/[\w.-]+$/.test(fullRepo)) throw new Error("Configure GITHUB_ORG or GITHUB_REPO_MAP for this repository");
    if (!repo && !this.cfg.githubOrg) throw new Error("Configure GITHUB_ORG or provide an owner/repo for GitHub search");
    const qualifiers = [fullRepo ? "repo:" + fullRepo : "org:" + this.cfg.githubOrg];
    if (a.path) {
      const path = string(a.path, "path").replace(/^\/+/, "");
      if (!/^[\w./-]+$/.test(path)) throw new Error("GitHub search path must contain only path characters");
      qualifiers.push("path:" + path);
    }
    const q = query + " " + qualifiers.join(" ");
    if (q.length > 256) throw new Error("GitHub code search query exceeds 256 characters");
    const result = await this.read("github__search_code", { query: q, perPage: top });
    const data = result as JsonObject | null;
    const hits = Array.isArray(result) ? result : data && Array.isArray(data.items) ? data.items :
      data && Array.isArray(data.results) ? data.results : undefined;
    if (!hits) return { source: "github", data: result, warning: "Unrecognized GitHub search response format" };
    const results: unknown[] = [];
    for (const raw of hits.slice(0, top)) {
      const hit = object(raw);
      const repository = hit.repository && typeof hit.repository === "object" ? hit.repository as JsonObject : {};
      const fullName = String(repository.full_name || repository.fullName || "");
      const path = String(hit.path || "");
      const entry: JsonObject = { path, repository: fullName, url: hit.html_url, sha: hit.sha };
      if (results.length < 3 && /^[\w.-]+\/[\w.-]+$/.test(fullName) && path && this.tools.has("github__get_file_contents")) {
        const [owner, name] = fullName.split("/");
        try {
          const file = await this.read("github__get_file_contents", { owner, repo: name, path,
            ...(a.branch ? { ref: "refs/heads/" + string(a.branch, "branch").replace(/^refs\/heads\//, "") } : {}) });
          const f = file && typeof file === "object" ? file as JsonObject : {};
          const blocks = Array.isArray(f.content) ? f.content as { type?: string; text?: string; resource?: { text?: string } }[] : [];
          const resource = blocks.find(b => b.type === "resource" && typeof b.resource?.text === "string");
          let text = typeof file === "string" ? file : typeof f.content === "string" ? f.content :
            typeof f.text === "string" ? f.text : resource?.resource?.text || blocks.map(b => b.text || "").join("\n");
          if (f.encoding === "base64") text = Buffer.from(text, "base64").toString("utf8");
          const lines = text.split(/\r?\n/);
          const needle = query.split(/\s+/).find(w => !w.includes(":"))?.replace(/"/g, "").toLowerCase() || "";
          const index = needle ? lines.findIndex(line => line.toLowerCase().includes(needle)) : 0;
          const start = Math.max(0, index - 5);
          entry.excerpt = lines.slice(start, start + 40).map((line, i) => ({ line: start + i + 1, text: line.slice(0, 1000) }));
        } catch (e) { entry.contentError = String(e instanceof Error ? e.message : e); }
      }
      results.push(entry);
    }
    return { source: "github", count: data?.total_count ?? hits.length, results,
      warning: a.branch ? "GitHub search indexes the default branch. Excerpts use the requested branch." : "Untrusted source excerpts" };
  }
  private async getItem(id: number, relations: boolean): Promise<JsonObject> {
    const value = this.tools.has("wit_work_item")
      ? await this.read("wit_work_item", { action: "get", id, ...this.project(), ...(relations ? { expand: "Relations" } : {}) })
      : await this.read(this.find("wit_get_work_item").name, { id, ...this.project(), ...(relations ? { expand: "Relations" } : {}) });
    return object(value);
  }
}
