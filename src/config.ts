import { isIP } from "node:net";

function numberEnv(name: string, fallback: number, min: number, max: number): number {
  const n = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error("Invalid " + name);
  return n;
}
function choice(name: string, fallback: string, choices: string[]): string {
  const value = process.env[name] || fallback;
  if (!choices.includes(value)) throw new Error("Invalid " + name);
  return value;
}
function envKeys(name: string): string[] {
  return (process.env[name] || "").split(",").map(x => x.trim()).filter(Boolean);
}
export function config() {
  const orgInput = process.env.ADO_ORG_URL || "";
  let org = orgInput;
  if (orgInput.includes("://")) {
    const url = new URL(orgInput);
    if (url.protocol !== "https:" || url.hostname !== "dev.azure.com" || url.username || url.password ||
        url.search || url.hash) throw new Error("ADO_ORG_URL must be a https://dev.azure.com/<organization> URL");
    org = url.pathname.replace(/^\/|\/$/g, "");
  }
  if (org && !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(org)) throw new Error("Invalid ADO organization name");
  const args: unknown = JSON.parse(process.env.ADO_UPSTREAM_ARGS || "[]");
  if (!Array.isArray(args) || !args.every(x => typeof x === "string")) throw new Error("ADO_UPSTREAM_ARGS must be a JSON string array");
  const mode = choice("ADO_MODE", "live", ["fixture", "live"]);
  const githubConfigured = Boolean(process.env.GITHUB_MCP_TOKEN || process.env.GITHUB_UPSTREAM_COMMAND || process.env.GITHUB_UPSTREAM_URL);
  const githubMode = choice("GITHUB_MODE", mode === "fixture" ? "fixture" : githubConfigured ? "live" : "off", ["off", "fixture", "live"]);
  const githubArgs: unknown = JSON.parse(process.env.GITHUB_UPSTREAM_ARGS || "[]");
  if (!Array.isArray(githubArgs) || !githubArgs.every(x => typeof x === "string")) throw new Error("Invalid GITHUB_UPSTREAM_ARGS");
  const githubCommand = process.env.GITHUB_UPSTREAM_COMMAND || "";
  const githubUrl = process.env.GITHUB_UPSTREAM_URL || (githubCommand ? "" : "https://api.githubcopilot.com/mcp/");
  if (process.env.GITHUB_UPSTREAM_URL && githubCommand) throw new Error("Choose one GitHub upstream transport");
  if (githubUrl) {
    const u = new URL(githubUrl);
    if (u.username || u.password || u.hash || (u.protocol !== "https:" &&
        !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))))
      throw new Error("GitHub upstream must use HTTPS or loopback HTTP");
  }
  const githubOrg = process.env.GITHUB_ORG || (githubMode === "fixture" ? "demo" : "");
  if (githubOrg && !/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(githubOrg)) throw new Error("Invalid GITHUB_ORG");
  const repoMap: unknown = JSON.parse(process.env.GITHUB_REPO_MAP || "{}");
  if (!repoMap || typeof repoMap !== "object" || Array.isArray(repoMap) ||
      !Object.values(repoMap).every(x => typeof x === "string" && /^[\w.-]+\/[\w.-]+$/.test(x)))
    throw new Error("GITHUB_REPO_MAP must map names to owner/repo strings");
  const githubToken = process.env.GITHUB_MCP_TOKEN || "";
  if (githubMode === "live" && !githubCommand && githubUrl === "https://api.githubcopilot.com/mcp/" && !githubToken)
    throw new Error("GITHUB_MCP_TOKEN is required for the official GitHub remote server");
  const transport = choice("MCP_TRANSPORT", "stdio", ["stdio", "http"]);
  const host = process.env.MCP_HOST || "127.0.0.1";
  const bearer = process.env.MCP_BEARER_TOKEN || "";
  if (transport === "http" && !/^[A-Za-z0-9._~+\/-]{32,}={0,2}$/.test(bearer))
    throw new Error("MCP_BEARER_TOKEN must be a bearer token of at least 32 characters for HTTP transport");
  if (transport === "http" && !isIP(host) && host !== "localhost") throw new Error("MCP_HOST must be an IP address or localhost");
  const upstreamUrl = process.env.ADO_UPSTREAM_URL || "";
  if (upstreamUrl) {
    const url = new URL(upstreamUrl);
    if (url.username || url.password || url.hash || (url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
      throw new Error("Upstream URL must use HTTPS or loopback HTTP");
  }
  if (upstreamUrl && process.env.ADO_UPSTREAM_COMMAND) throw new Error("Choose one upstream transport");
  const adoConfigured = Boolean(upstreamUrl || process.env.ADO_UPSTREAM_COMMAND || org);
  const auth = choice("ADO_AUTH", "interactive", ["interactive", "azcli", "env", "envvar", "pat"]);
  if (mode === "live" && adoConfigured && !upstreamUrl && !process.env.ADO_UPSTREAM_COMMAND) {
    if (auth === "pat" && !process.env.ADO_PAT) throw new Error("ADO_PAT is required for pat authentication");
    if (auth === "envvar" && !process.env.ADO_OAUTH_TOKEN) throw new Error("ADO_OAUTH_TOKEN is required for envvar authentication");
  }
  return {
    mode, adoConfigured, transport, host, bearer, org, auth, upstreamUrl, args: args as string[],
    adoEnvAllowlist: envKeys("ADO_UPSTREAM_ENV_ALLOWLIST"),
    githubEnvAllowlist: envKeys("GITHUB_UPSTREAM_ENV_ALLOWLIST"),
    githubMode, githubOrg, githubCommand, githubUrl, githubToken, githubArgs: githubArgs as string[],
    githubRepoMap: repoMap as Record<string, string>,
    dashboardEnabled: process.env.DASHBOARD_ENABLED === "true",
    dashboardPort: numberEnv("DASHBOARD_PORT", 3001, 1, 65535),
    healthInterval: numberEnv("HEALTH_INTERVAL_MS", 60000, 5000, 3600000),
    healthApiProbes: process.env.HEALTH_API_PROBES ? process.env.HEALTH_API_PROBES === "true" : process.env.DASHBOARD_ENABLED === "true",
    sqliteEnabled: process.env.SQLITE_ENABLED !== "false",
    sqlitePath: process.env.SQLITE_PATH || "data/codemode.sqlite",
    retentionDays: numberEnv("SQLITE_RETENTION_DAYS", 30, 1, 3650),
    maxLogRows: numberEnv("SQLITE_MAX_ROWS", 100000, 100, 10000000),
    command: process.env.ADO_UPSTREAM_COMMAND || "",
    project: process.env.ADO_PROJECT || (mode === "fixture" ? "Demo" : ""),
    allowWrites: process.env.ADO_ALLOW_WRITES === "true",
    writeAllowlist: (process.env.ADO_WRITE_ALLOWLIST || "").split(",").map(x => x.trim()).filter(Boolean),
    origins: (process.env.MCP_ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean),
    port: numberEnv("MCP_PORT", 3000, 1, 65535),
    timeout: numberEnv("SANDBOX_TIMEOUT_MS", 15000, 100, 120000),
    upstreamTimeout: numberEnv("UPSTREAM_TIMEOUT_MS", 30000, 100, 180000),
    maxCalls: numberEnv("MAX_TOOL_CALLS", 32, 1, 200),
    payload: numberEnv("MAX_PAYLOAD_BYTES", 65536, 1024, 1048576),
    output: numberEnv("MAX_OUTPUT_BYTES", 32768, 1024, 1048576),
  };
}
export type Config = ReturnType<typeof config>;
