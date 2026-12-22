import { object, type JsonObject, type Tool, type Upstream } from "./types.ts";

const schema = (properties: JsonObject, required: string[] = []): JsonObject =>
  ({ type: "object", properties, required, additionalProperties: false });
const s = { type: "string" }, n = { type: "number" };
const tool = (name: string, description: string, inputSchema: JsonObject): Tool => ({ name, description, inputSchema });
const tools: Tool[] = [
  tool("search_code", "Search code across repositories", schema({ searchText: s, project: { type: "array", items: s }, filters: { type: "object" }, top: n }, ["searchText"])),
  tool("wit_work_item", "Retrieve work item data and comments", schema({ action: { type: "string", enum: ["get", "list_comments"] }, id: n, workItemId: n, project: s, expand: s, top: n }, ["action"])),
  tool("wit_work_item_write", "Update work item fields using JSON Patch", schema({ action: { type: "string", enum: ["update"] }, id: n, project: s, updates: { type: "array", items: { type: "object" } } }, ["action", "id", "updates"])),
  tool("wiki", "Read wiki pages", schema({ action: { type: "string", enum: ["get_page_content", "get_page"] }, wikiIdentifier: s, project: s, path: s, recursionLevel: s }, ["action", "wikiIdentifier", "project", "path"])),
  tool("repo_branch", "List or get branches", schema({ action: { type: "string", enum: ["list", "get"] }, project: s, repository: s }, ["action"])),
  tool("repo_pull_request", "Get pull request context", schema({ action: { type: "string", enum: ["get", "list"] }, project: s, pullRequestId: n }, ["action"])),
  tool("repo_search_commits", "Search commit messages", schema({ searchText: s, project: { type: "array", items: s }, repository: { type: "array", items: s } }, ["searchText"])),
];
const source = [
  { repository: "gateway", path: "/src/auth/session.ts", content: "export async function validateSession(token: string) {\n  return sessionStore.lookup(token);\n}" },
  { repository: "gateway", path: "/src/auth/policy.ts", content: "export function authorize(role: string) {\n  return role === 'admin';\n}" },
];
export class FixtureUpstream implements Upstream {
  private items = new Map<number, JsonObject>([[42, {
    id: 42, rev: 3, url: "https://example.invalid/workitems/42",
    fields: { "System.Title": "Validate expired sessions", "System.TeamProject": "Demo",
      "System.Description": "<p>Reject expired sessions at the gateway.</p>",
      "Microsoft.VSTS.Common.AcceptanceCriteria": "Expired sessions return 401; valid sessions remain accepted." },
    relations: [{ rel: "System.LinkTypes.Related", url: "https://example.invalid/workitems/43" }],
  }]]);
  async listTools() { return structuredClone(tools); }
  async call(name: string, args: JsonObject): Promise<unknown> {
    if (name === "search_code") {
      const filters = (args.filters || {}) as JsonObject;
      const query = String(args.searchText).toLowerCase();
      const repos = filters.Repository as string[] | undefined, paths = filters.Path as string[] | undefined;
      return { results: source.filter(f => (!repos || repos.includes(f.repository)) &&
        (!paths || paths.some(p => f.path.includes(p))) && (f.content + f.path).toLowerCase().includes(query))
        .slice(0, Number(args.top || 10)).map(f => ({ ...f, project: "Demo", branch: "main",
          lines: f.content.split("\n").map((text, i) => ({ line: i + 1, text })) })) };
    }
    if (name === "wit_work_item") {
      const id = Number(args.id || args.workItemId), item = this.items.get(id);
      if (!item) throw new Error("Work item not found");
      if (args.action === "list_comments") return { comments: [{ text: "Check gateway behavior during rollout.", id: 1 }] };
      if (args.action !== "get") throw new Error("Unsupported action");
      const copy = structuredClone(item);
      if (!args.expand) delete copy.relations;
      return copy;
    }
    if (name === "wit_work_item_write" && args.action === "update") {
      const item = this.items.get(Number(args.id));
      if (!item) throw new Error("Work item not found");
      const updates = args.updates as JsonObject[];
      if (updates[0]?.op !== "test" || updates[0]?.path !== "/rev" || updates[0]?.value !== item.rev)
        throw new Error("Revision conflict");
      for (const patch of updates.slice(1)) {
        if (patch.path !== "/fields/System.Description") throw new Error("Unsupported fixture field");
        object(item.fields)["System.Description"] = patch.value;
      }
      item.rev = Number(item.rev) + 1;
      return structuredClone(item);
    }
    if (name === "wiki") {
      if (args.path !== "/Architecture/Sessions" && args.path !== "/") throw new Error("Wiki page not found");
      return args.action === "get_page" ? { path: args.path, subPages: [{ path: "/Architecture/Sessions/Expiry" }] }
        : { path: args.path, content: "# Sessions\nThe gateway validates sessions through sessionStore.\nExpired tokens must return HTTP 401." };
    }
    if (name === "repo_branch") return { branches: [{ name: "main", objectId: "abc123" }] };
    if (name === "repo_pull_request") return { pullRequestId: 7, title: "Session expiry validation", sourceRefName: "refs/heads/session-expiry" };
    if (name === "repo_search_commits") return { commits: [{ commitId: "abc123", comment: "Validate expired sessions" }] };
    throw new Error("Unknown fixture tool");
  }
  async close() {}
}
