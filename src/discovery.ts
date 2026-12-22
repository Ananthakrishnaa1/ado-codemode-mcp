import { classify, scrub } from "./security.ts";
import type { JsonObject, Tool } from "./types.ts";

export function searchTools(tools: Tool[], query: string) {
  const words = query.toLowerCase().split(/\W+/).filter(Boolean);
  if (!words.length) return [];
  return tools.map(tool => {
    const name = tool.name.toLowerCase(), desc = (tool.description || "").toLowerCase();
    const score = words.reduce((n, w) => n + (name.includes(w) ? 3 : 0) + (desc.includes(w) ? 1 : 0), 0);
    return { tool, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .slice(0, 20).map(({ tool }) => ({ name: tool.name, description: (tool.description || "").slice(0, 240),
      policy: classify(tool) === "read" ? "read" : "write or action-dependent" }));
}
function tsType(schema: unknown, depth = 0): string {
  if (!schema || typeof schema !== "object" || depth > 8) return "unknown";
  const s = schema as JsonObject;
  if (Array.isArray(s.enum)) return s.enum.map(x => JSON.stringify(x)).join(" | ") || "never";
  if (Array.isArray(s.anyOf) || Array.isArray(s.oneOf)) return ((s.anyOf || s.oneOf) as unknown[]).map(x => tsType(x, depth + 1)).join(" | ");
  if (s.type === "array") return "Array<" + tsType(s.items, depth + 1) + ">";
  if (s.type === "object" || s.properties) {
    const props = (s.properties || {}) as JsonObject, required = (s.required || []) as string[];
    if (!Object.keys(props).length) return "Record<string, unknown>";
    return "{ " + Object.entries(props).map(([k, v]) => JSON.stringify(k) + (required.includes(k) ? "" : "?") + ": " + tsType(v, depth + 1)).join("; ") + " }";
  }
  if (s.type === "integer" || s.type === "number") return "number";
  if (s.type === "string" || s.type === "boolean" || s.type === "null") return s.type;
  return "unknown";
}
export function describeTools(tools: Tool[], names: string[]) {
  return [...new Set(names)].map(name => {
    const t = tools.find(x => x.name === name);
    if (!t) return { name, error: "Tool not found" };
    return scrub({ name, description: t.description || "", signature: "(args: " +
      tsType(t.inputSchema) + ") => Promise<unknown>", inputSchema: t.inputSchema });
  });
}
