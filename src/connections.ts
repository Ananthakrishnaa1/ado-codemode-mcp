import type { Config } from "./config.ts";
import { FixtureUpstream } from "./fixture.ts";
import { connectGithub } from "./federation.ts";
import { McpUpstream } from "./upstream.ts";
import { log } from "./security.ts";
import type { JsonObject, Tool, Upstream } from "./types.ts";

export interface Health {
  provider: "ado" | "github";
  mode: string;
  status: "connecting" | "connected" | "degraded" | "disabled";
  lastChecked: string | null;
  lastSuccess: string | null;
  toolCount: number;
  probe: "api" | "mcp";
  detail: string | null;
}
export class Provider implements Upstream {
  readonly health: Health;
  private client?: Upstream;
  private tools: Tool[] = [];
  private factory: () => Promise<Upstream>;
  private checking = false;
  private stopped = false;
  private ready = false;
  private apiProbes: boolean;
  constructor(provider: "ado" | "github", mode: string, factory: () => Promise<Upstream>, apiProbes = true) {
    this.factory = factory;
    this.apiProbes = apiProbes;
    this.health = { provider, mode, status: mode === "off" || mode === "unconfigured" ? "disabled" : "connecting",
      lastChecked: null, lastSuccess: null, toolCount: 0, probe: "mcp",
      detail: mode === "unconfigured" ? "Configure this provider to connect." : null };
  }
  private status(status: Health["status"]) {
    const changed = this.health.status !== status;
    this.health.status = status;
    this.health.lastChecked = new Date().toISOString();
    if (status === "connected") { this.health.lastSuccess = this.health.lastChecked; this.health.detail = null; }
    if (changed) log("connection_status", { provider: this.health.provider, status });
  }
  get available() { return this.ready; }
  async check() {
    if (this.stopped || this.checking || this.health.status === "disabled") return;
    this.checking = true;
    try {
      if (!this.client) {
        this.status("connecting");
        const client = await this.factory();
        if (this.stopped) { await client.close(); return; }
        this.client = client;
      }
      const tools = await this.client.listTools();
      this.ready = true;
      this.tools = tools;
      this.health.toolCount = tools.length;
      const probeName = this.health.provider === "ado" ? "core_list_projects" : "get_me";
      const probe = this.apiProbes ? tools.find(t => t.name === probeName) : undefined;
      const required = probe?.inputSchema.required;
      if (probe && (!Array.isArray(required) || required.length === 0)) {
        const props = (probe.inputSchema.properties || {}) as JsonObject;
        this.health.probe = "api";
        try { await this.client.call(probeName, Object.hasOwn(props, "top") ? { top: 1 } : {}); }
        catch (e) {
          this.health.detail = "API probe failed. Check the account and its permissions.";
          this.status("degraded");
          log("connection_probe_failed", { provider: this.health.provider, error: e instanceof Error ? e.message : String(e) });
          return;
        }
      } else this.health.probe = "mcp";
      if (this.stopped) return;
      this.status("connected");
    } catch (e) {
      await this.client?.close().catch(() => {});
      this.client = undefined;
      this.ready = false;
      this.health.detail = e instanceof Error && e.message === "Upstream timeout"
        ? "Upstream timed out. Check installation, network access and sign-in."
        : "Could not connect to the upstream MCP server. Check its configuration and sign-in.";
      this.status("degraded");
      log("connection_check_failed", { provider: this.health.provider,
        error: e instanceof Error ? e.message : String(e) });
    } finally { this.checking = false; }
  }
  async listTools() { return this.tools; }
  async call(name: string, args: JsonObject) {
    if (!this.client || !this.ready) throw new Error(this.health.provider + " connection unavailable");
    return this.client.call(name, args);
  }
  async close() {
    this.stopped = true;
    this.ready = false;
    const client = this.client; this.client = undefined;
    await client?.close();
  }
}
export function providers(cfg: Config): [Provider, Provider] {
  const ado = new Provider("ado", cfg.mode === "live" && !cfg.adoConfigured ? "unconfigured" : cfg.mode, async () => {
    if (cfg.mode === "fixture") return new FixtureUpstream();
    const live = new McpUpstream(cfg);
    try { await live.connect(); return live; }
    catch (e) { await live.close(); throw e; }
  }, cfg.healthApiProbes);
  const github = new Provider("github", cfg.githubMode === "off" ? "unconfigured" : cfg.githubMode, async () => {
    const client = await connectGithub(cfg);
    if (!client) throw new Error("GitHub is disabled");
    return client;
  }, cfg.healthApiProbes);
  return [ado, github];
}
