import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import type { Config } from "./config.ts";
import { log } from "./security.ts";
import { object, type JsonObject, type Tool, type Upstream } from "./types.ts";

export const protocolVersion = "2025-06-18";
export function unwrap(value: unknown): unknown {
  const v = value as { isError?: boolean; structuredContent?: unknown;
    content?: { type: string; text?: string; resource?: { text?: string } }[] };
  if (v && typeof v === "object" && (v.content || v.structuredContent)) {
    const text = v.content?.filter(x => x.type === "text").map(x => x.text || "").join("\n") || "";
    if (v.isError) throw new Error(text || "Upstream tool failed");
    if (v.structuredContent !== undefined) return v.structuredContent;
    const resources = (v.content || []).filter(x => x.type === "resource" && typeof x.resource?.text === "string")
      .map(x => x.resource!.text!);
    if (resources.length) return resources.length === 1 ? resources[0] : resources;
    try { return JSON.parse(text); } catch { return text; }
  }
  return value;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
export class McpUpstream implements Upstream {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private next = 1;
  private session = "";
  private cfg: Config;
  private github: boolean;
  private bearer: string;
  private closed = false;
  constructor(cfg: Config, options: { github?: boolean; bearer?: string } = {}) {
    this.cfg = cfg; this.github = options.github === true;
    this.bearer = options.bearer ?? process.env.ADO_UPSTREAM_BEARER ?? "";
  }
  async connect() {
    const c = this.cfg;
    if (!c.upstreamUrl) {
      let command = c.command, args = c.args;
      const env = { ...process.env };
      for (const key of Object.keys(env)) {
        if (/^MCP_BEARER_TOKEN$/i.test(key) || (this.github ? /^(ADO_|PERSONAL_ACCESS_TOKEN|AZURE_)/i.test(key) :
            /^(GITHUB_MCP_TOKEN|GITHUB_PERSONAL_ACCESS_TOKEN|GITHUB_TOKEN)$/i.test(key))) delete env[key];
      }
      if (this.github && this.bearer) env.GITHUB_PERSONAL_ACCESS_TOKEN = this.bearer;
      if (this.github) env.GITHUB_READ_ONLY = "1";
      if (!command) {
        command = process.platform === "win32" ? process.execPath : "npx";
        args = process.platform === "win32"
          ? [join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js"), "-y", "@azure-devops/mcp", c.org, "--authentication", c.auth]
          : ["-y", "@azure-devops/mcp", c.org, "--authentication", c.auth];
        if (c.project) env.ado_mcp_project = c.project;
        if (c.auth === "pat") env.PERSONAL_ACCESS_TOKEN = Buffer.from("ado:" + process.env.ADO_PAT).toString("base64");
        if (c.auth === "envvar") env.ADO_MCP_AUTH_TOKEN = process.env.ADO_OAUTH_TOKEN;
      }
      this.child = spawn(command, args, { env, stdio: "pipe", windowsHide: true, shell: false });
      const child = this.child;
      const lines = createInterface({ input: child.stdout });
      lines.on("line", line => {
        if (Buffer.byteLength(line) > 16 * 1024 * 1024) { this.fail("Upstream message too large"); child.kill(); return; }
        try {
          const msg = JSON.parse(line);
          if (typeof msg.id !== "number") return;
          const p = this.pending.get(msg.id);
          if (!p) return;
          clearTimeout(p.timer); this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || "Upstream RPC error"));
          else p.resolve(msg.result);
        } catch { log("upstream_invalid_message"); }
      });
      // Upstream stderr may contain credentials or source content.
      child.stderr.on("data", () => {});
      child.on("error", () => this.fail("Unable to start upstream process"));
      child.on("exit", () => this.fail("Upstream process exited"));
      child.stdin.on("error", () => this.fail("Upstream pipe closed"));
    }
    const init = await this.rpc("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "ado-codemode-mcp", version: "1.0.0" } }) as { protocolVersion?: string };
    if (!init.protocolVersion) throw new Error("Invalid upstream initialization");
    await this.rpc("notifications/initialized", undefined, true);
  }
  private fail(message: string) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(message)); }
    this.pending.clear();
    this.closed = true;
  }
  private async rpc(method: string, params?: unknown, notification = false): Promise<unknown> {
    if (this.closed) throw new Error("Upstream is closed");
    const id = this.next++;
    const message = { jsonrpc: "2.0", ...(notification ? {} : { id }), method, ...(params === undefined ? {} : { params }) };
    if (this.cfg.upstreamUrl) {
      const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", "MCP-Protocol-Version": protocolVersion };
      if (this.session) headers["mcp-session-id"] = this.session;
      if (this.bearer) headers.authorization = "Bearer " + this.bearer;
      if (this.github) headers["X-MCP-Readonly"] = "true";
      const res = await fetch(this.cfg.upstreamUrl, { method: "POST", headers, body: JSON.stringify(message),
        signal: AbortSignal.timeout(this.cfg.upstreamTimeout), redirect: "error" });
      if (!res.ok) throw new Error("Upstream HTTP status " + res.status);
      this.session = res.headers.get("mcp-session-id") || this.session;
      if (notification) { await res.body?.cancel(); return; }
      let reply: any;
      if (res.headers.get("content-type")?.includes("text/event-stream")) {
        reply = await readEventReply(res, id);
      } else reply = JSON.parse(await readBody(res, 16 * 1024 * 1024));
      if (!reply || reply.id !== id) throw new Error("Invalid upstream response");
      if (reply.error) throw new Error(reply.error.message || "Upstream RPC error");
      return reply.result;
    }
    if (!this.child) throw new Error("Upstream not connected");
    if (notification) { this.child.stdin.write(JSON.stringify(message) + "\n"); return; }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("Upstream timeout")); }, this.cfg.upstreamTimeout);
      this.pending.set(id, { resolve, reject, timer });
      this.child!.stdin.write(JSON.stringify(message) + "\n");
    });
  }
  async listTools(): Promise<Tool[]> {
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.rpc("tools/list", cursor ? { cursor } : {}) as { tools: Tool[]; nextCursor?: string };
      if (!Array.isArray(page.tools)) throw new Error("Invalid upstream tool list");
      tools.push(...page.tools); cursor = page.nextCursor;
      if (tools.length > 2000) throw new Error("Too many upstream tools");
    } while (cursor);
    return tools;
  }
  async call(name: string, args: JsonObject): Promise<unknown> {
    return unwrap(await this.rpc("tools/call", { name, arguments: args }));
  }
  async close() {
    this.fail("Upstream closed");
    this.child?.kill();
    if (this.session && this.cfg.upstreamUrl) {
      const headers: Record<string, string> = { "mcp-session-id": this.session, "MCP-Protocol-Version": protocolVersion };
      if (this.bearer) headers.authorization = "Bearer " + this.bearer;
      await fetch(this.cfg.upstreamUrl, { method: "DELETE", headers, signal: AbortSignal.timeout(2000), redirect: "error" }).catch(() => {});
    }
  }
}
async function readEventReply(res: Response, id: number): Promise<unknown> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Empty upstream event stream");
  const decoder = new TextDecoder();
  let buffer = "", total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 16 * 1024 * 1024) throw new Error("Upstream response too large");
      buffer += decoder.decode(value, { stream: true });
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const event = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = event.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).replace(/^ /, "")).join("\n");
        try { const message = JSON.parse(data); if (message.id === id) return message; } catch {}
      }
    }
    throw new Error("Upstream event stream ended without a response");
  } finally { await reader.cancel().catch(() => {}); }
}
async function readBody(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); throw new Error("Upstream response too large"); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
