import type { Config } from "./config.ts";
import type { Kind, Tool } from "./types.ts";

// Explicit read lists are intentionally conservative. New names and actions fail closed.
const reads = new Set([
  "github__search_code", "github__get_file_contents", "github__search_repositories",
  "github__list_branches", "github__list_commits", "github__get_commit",
  "github__pull_request_read", "github__get_pull_request", "github__get_pull_request_files",
  "core_list_projects", "core_list_project_teams", "core_get_identity_ids",
  "search_code", "search_wiki", "search_workitem", "repo_search_commits",
  "repo_get_repo_by_name_or_id", "repo_list_repos_by_project", "repo_list_branches_by_repo",
  "repo_get_branch_by_name", "repo_get_file_content", "repo_list_directory",
  "repo_get_pull_request_by_id", "repo_list_pull_requests_by_repo_or_project", "repo_pull_request_org",
  "repo_list_pull_request_threads", "repo_list_pull_request_thread_comments",
  "repo_list_pull_requests_by_commits", "wit_get_work_item", "wit_get_work_items_batch_by_ids",
  "wit_list_work_item_comments", "wit_list_work_item_revisions", "wit_get_work_item_type",
  "wiki_get_wiki", "wiki_list_wikis", "wiki_list_pages", "wiki_get_page", "wiki_get_page_content",
]);
const actionReads: Record<string, Set<string>> = {
  wit_work_item: new Set(["get", "get_batch", "list_comments", "my", "list_revisions", "list_for_iteration", "list_for_artifact", "get_type"]),
  wiki: new Set(["list_wikis", "get_wiki", "list_pages", "get_page", "get_page_content"]),
  repo_repository: new Set(["get", "list"]),
  repo_pull_request: new Set(["get", "list", "list_by_commits", "list_policy_evaluations"]),
  repo_pull_request_thread: new Set(["list", "list_comments"]),
  repo_branch: new Set(["get", "list", "list_mine"]),
  repo_file: new Set(["get_content", "list_directory"]),
  wit_query: new Set(["get", "get_results"]),
  work: new Set(["list_iterations", "list_team_iterations", "get_team_settings", "get_team_capacity", "get_iteration_capacities"]),
};
const knownActions = new Set(["get", "get_batch", "list", "list_comments", "get_content", "list_directory",
  "list_wikis", "get_wiki", "list_pages", "get_page", "get_page_content", "create", "update",
  "delete", "add", "remove", "list_revisions", "get_type", "list_for_iteration", "list_by_commits"]);
export function safeAction(value: unknown): string | null {
  return typeof value === "string" && knownActions.has(value) ? value : null;
}
export function classify(tool: Tool, args: Record<string, unknown> = {}): Kind {
  if (Object.hasOwn(actionReads, tool.name)) return typeof args.action === "string" && actionReads[tool.name].has(args.action) ? "read" : "write";
  return reads.has(tool.name) && !Object.hasOwn(args, "action") ? "read" : "write";
}
export function scrub(value: unknown): unknown {
  const secrets = [process.env.ADO_PAT, process.env.ADO_OAUTH_TOKEN, process.env.ADO_UPSTREAM_BEARER,
    process.env.PERSONAL_ACCESS_TOKEN, process.env.ADO_MCP_AUTH_TOKEN, process.env.MCP_BEARER_TOKEN,
    process.env.GITHUB_MCP_TOKEN, process.env.GITHUB_PERSONAL_ACCESS_TOKEN]
    .filter((x): x is string => !!x && x.length >= 4);
  for (const [key, value] of Object.entries(process.env)) {
    if (/(TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL)/i.test(key) && value && value.length >= 8) secrets.push(value);
  }
  if (process.env.ADO_PAT) {
    for (const user of ["ado", "user", "email"]) secrets.push(Buffer.from(user + ":" + process.env.ADO_PAT).toString("base64"));
  }
  const clean = (s: string) => {
    for (const secret of secrets) s = s.split(secret).join("[REDACTED]");
    return s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/_=.-]+/gi, "$1 [REDACTED]")
      .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[REDACTED]@")
      .replace(/((?:api[_-]?key|access[_-]?token|password|pat|secret)\s*[=:]\s*)[^\s,;"'&]+/gi, "$1[REDACTED]");
  };
  function visit(v: unknown, depth: number): unknown {
    if (depth > 32) return "[depth limit]";
    if (typeof v === "string") return clean(v);
    if (Array.isArray(v)) return v.map(x => visit(x, depth + 1));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) =>
      [clean(k), /^(authorization|password|token|pat|access_token|api_key|secret)$/i.test(k) ? "[REDACTED]" : visit(x, depth + 1)]));
    return v;
  }
  return visit(value, 0);
}
export function capped(value: unknown, bytes: number): unknown {
  const clean = scrub(value);
  const json = JSON.stringify(clean ?? null);
  if (Buffer.byteLength(json) <= bytes) return clean ?? null;
  // A JSON string excerpt retains source line breaks and paths while bounding transport size.
  let excerpt = json.slice(0, Math.floor(bytes / 2));
  const preview = () => ({ truncated: true, originalBytes: Buffer.byteLength(json), excerpt, warning: "Untrusted source data" });
  while (excerpt.length && Buffer.byteLength(JSON.stringify(preview())) > bytes)
    excerpt = excerpt.slice(0, Math.floor(excerpt.length * .8));
  return Buffer.byteLength(JSON.stringify(preview())) <= bytes ? preview() : "[truncated]";
}
export function mayWrite(config: Config, name: string): boolean {
  return config.allowWrites && config.writeAllowlist.includes(name);
}
let logSink: ((entry: Record<string, unknown>) => void) | undefined;
export function setLogSink(sink?: (entry: Record<string, unknown>) => void) { logSink = sink; }
export function log(event: string, data: Record<string, unknown> = {}) {
  const entry = scrub({ time: new Date().toISOString(), event, ...data }) as Record<string, unknown>;
  process.stderr.write(JSON.stringify(entry) + "\n");
  logSink?.(entry);
}
