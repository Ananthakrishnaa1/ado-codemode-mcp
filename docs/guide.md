<div align="center">

# ADO Code Mode MCP Guide

**Give agents a small interface to a large engineering workspace.**

Azure DevOps and GitHub context, accessed through on-demand discovery and bounded TypeScript execution.

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js 26+](https://img.shields.io/badge/Node.js-26%2B-347D39?style=flat-square&logo=nodedotjs&logoColor=white)
[![MIT license](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](../LICENSE)

[Why Code Mode](#why-code-mode) · [Architecture](#architecture) · [Savings](#cost-and-performance) · [Quick start](#local-quick-start) · [Workflows](#example-workflows)

</div>

A TypeScript Code Mode proxy for Azure DevOps and GitHub MCP. Agents see three tools and discover upstream schemas on demand. Short scripts combine results before returning them to the agent.

## Why Code Mode

Cloudflare introduced [Code Mode](https://blog.cloudflare.com/code-mode/) as a way to use MCP's discoverable APIs through code. Its approach lets a model compose tool calls in a sandbox, filter intermediate results and return only the information needed for the next decision.

This project applies that pattern to engineering context. The agent starts with three MCP tools, discovers relevant ADO or GitHub capabilities and submits a short script. The host executes authorized upstream calls and returns a compact result.

| Direct tool exposure | Code Mode proxy |
| --- | --- |
| Many tool schemas can occupy the model's context up front | Search and describe only the tools needed for the task |
| Intermediate results may pass through the model between calls | Scripts can filter, join and deduplicate results before returning them |
| Multi-step work may require repeated model turns | A script can orchestrate multiple calls in one execution |
| Each tool is surfaced individually to the agent | Host policies mediate calls, with limits and audit records |

For example, one execution can gather a work item, code matches and a wiki page, then return the collected context and any partial failures.

```ts
return await ado.bundleContext({
  workItemIds: [42],
  codeQueries: [{ query: "sessionStore", repo: "gateway", top: 5 }],
  wikiPaths: [{ wikiId: "docs", path: "/Architecture/Sessions" }]
});
```

## Architecture

![An agent uses three MCP tools to discover capabilities and execute code in the proxy. The host mediates calls to Azure DevOps and GitHub and records audit metadata in SQLite.](codemode-flow.svg)

The proxy owns credentials and upstream connections. The execution sandbox receives a limited `ado` interface. GitHub code search can be used explicitly or as a fallback when ADO returns no matches or lacks a search tool. SQLite stores operational metadata locally.

The proxy uses the `@cloudflare/codemode` MCP wrapper and Dynamic Worker executor. Public discovery remains lazy, and the host enforces write policies for SDK-dispatched calls. See [Execution runtime](#execution-runtime) for limitations.

## Cost and performance

The main opportunity is reducing **model context and orchestration overhead**. Savings depend on the number and size of schemas, tool results, model pricing, caching and how many turns the task requires.

### Illustrative schema budget

Suppose a client would otherwise load 80 upstream schemas at 500 tokens each. With Code Mode, suppose the three proxy schemas total 1,500 tokens and the agent requests two 500-token descriptions.

| Scenario | Assumed schema tokens |
| --- | ---: |
| Direct exposure | 80 × 500 = **40,000** |
| Code Mode, including discovery | 1,500 + 2 × 500 = **2,500** |
| Difference | **37,500 fewer tokens (93.75%)** |

This is a worked example, not a measured benchmark or a Cloudflare claim. It excludes script generation, tool results, repeated requests, output tokens and caching. At an illustrative input rate of USD 3 per million tokens, the difference is USD 0.1125 for one such uncached schema load. Actual billing depends on the model and cache behavior.

### Where performance can improve

- **Context size** · Filter large code and wiki results in the script and return focused excerpts.
- **Model turns** · Combine independent reads or use conditional logic within one execution. The upstream requests still happen.
- **Latency** · Parallel reads can reduce waiting when providers permit it. Sandbox startup and discovery add overhead, so simple one-tool tasks may be faster directly.
- **Cost** · Smaller inputs and fewer model turns can lower token spend. Upstream API usage and hosting costs still apply.

For a real comparison, run the same tasks with direct tools and Code Mode. Record model input/output tokens, cached tokens, model turns, wall time, upstream calls, and success rate. The dashboard and SQLite audit log report upstream call counts and durations. Collect token usage from the model client.

Cloudflare's article describes the design and qualitative benefits. This repository has no measured end-to-end token or latency benchmark yet.

## Local quick start

Install Node.js 26 or later and the project dependencies. Fixture mode runs without ADO or GitHub credentials.

```powershell
npm ci
Copy-Item .env.example .env  # Skip if .env already exists
# Set ADO_ORG_URL, authentication and a random MCP_BEARER_TOKEN in .env first.
# Generate a token with: node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm test
npm run dashboard
```

The dashboard is at [http://127.0.0.1:3001](http://127.0.0.1:3001) and its MCP endpoint is `http://127.0.0.1:3000/mcp`. The proxy defaults to live mode. Without an ADO configuration, the dashboard shows **Not configured**. For stdio, use `npm start` with `MCP_TRANSPORT=stdio`.

## Local dashboard

Launch the proxy and dashboard together.

```powershell
npm run dashboard
```

Open [http://127.0.0.1:3001](http://127.0.0.1:3001). This command uses HTTP for MCP on port 3000 and requires a random `MCP_BEARER_TOKEN` of at least 32 characters. Store it privately in `.env`. For stdio, set `DASHBOARD_ENABLED=true` and use the normal stdio launch instead.

The dashboard shows ADO and GitHub connection status, last checks, a searchable tool directory with descriptions, hourly call volume, failures and recent activity. It refreshes every 10 seconds. Connection checks run every `HEALTH_INTERVAL_MS`. When available, the dashboard enables read-only API probes using project listing or the GitHub identity tool. Otherwise it checks MCP tool listing. Set `HEALTH_API_PROBES=false` to use MCP checks only. An API probe failure marks the connection degraded and allows other authorized tools to keep working.

If the ADO transport is unavailable at startup, an enabled dashboard remains available and retries. The MCP listener starts once ADO connects. GitHub connections are retried independently. A failed periodic transport check triggers reconnection.

The dashboard binds to loopback only and serves read-only endpoints with host, origin and content security checks. It contains tool descriptions and operational metadata. Any local user able to access the port can view them. Avoid exposing it through a public proxy.

## SQLite audit log

SQLite logging is enabled by default and creates `data/codemode.sqlite` relative to the working directory. The database records script start/end, tool names, provider, duration, success, dry-run and mutation flags, execution IDs, partial batch failures and connection state changes. Execution IDs correlate calls with their script. Tool arguments, source content, credentials and script bodies are excluded.

The database uses WAL mode. Retention defaults to 30 days and 100,000 rows. Cleanup runs at startup and every 100 events. Set `SQLITE_PATH` to another path or `:memory:` for ephemeral storage. Set `SQLITE_ENABLED=false` to keep only the latest 200 events in memory.

Example queries for a SQLite client

```sql
SELECT time, provider, tool, duration_ms, ok, execution_id
FROM audit_events WHERE event = 'upstream_call'
ORDER BY id DESC LIMIT 50;

SELECT provider, count(*) AS calls
FROM audit_events WHERE event = 'upstream_call'
GROUP BY provider;
```

Treat the database and its WAL files as local operational data. They are ignored by Git. SQLite write failures are reported to stderr and the dashboard switches to degraded storage status.

For TypeScript checking and a compiled build, install the development dependencies.

```powershell
npm install
npm run typecheck
npm run build
npm run start:dist
```

The optional `npm run demo` runs context, brief, risk, preview and update examples against a fresh in-memory fixture. Fixture mode requires an explicit `ADO_MODE=fixture` setting. The fixture contains work item **42**, repository **gateway**, and wiki **docs** at **/Architecture/Sessions**. Fixture changes reset on restart. No ADO credentials or network access are needed.

## Connect an agent

For clients that accept a `mcpServers` configuration, use absolute paths. Replace the example path with your checkout location.

```json
{
  "mcpServers": {
    "ado-code-mode": {
      "command": "node",
      "args": [
        "--env-file-if-exists=/absolute/path/to/ado-codemode-mcp/.env",
        "/absolute/path/to/ado-codemode-mcp/src/index.ts"
      ]
    }
  }
}
```

On Windows, use escaped backslashes in JSON paths. For VS Code, place the server under `servers` in `.vscode/mcp.json` and add `"type": "stdio"` to its entry. Launch Node directly so stdout contains only MCP messages. A compiled deployment can point at `dist/index.js`.

For HTTP clients, configure a Streamable HTTP server with the endpoint URL. Send `MCP_BEARER_TOKEN` in the `Authorization: Bearer ...` header. HTTP requires a token for every bind address. HTTP uses sessions and supports POST and DELETE. GET returns 405. Origin and loopback Host checks protect local browser access. Use TLS and an authenticated reverse proxy for remote deployments.

## Live Azure DevOps

Set `ADO_MODE=live` and `ADO_ORG_URL` to your organization URL or name. Set `ADO_PROJECT` for the default project and wiki helpers. No organization is built in.

By default the host launches the locally installed, exactly pinned Microsoft `@azure-devops/mcp` package. Run `npm ci` to install from the lockfile. Live ADO requests still require network access. The server receives the organization name and `--authentication` option.

| ADO_AUTH | Host setup |
| --- | --- |
| `interactive` | Microsoft sign-in through the upstream server |
| `azcli` | Active Azure CLI login |
| `env` | Azure Identity credential chain |
| `envvar` | Set `ADO_OAUTH_TOKEN` to an Azure DevOps bearer token |
| `pat` | Set `ADO_PAT` to the raw PAT |

For PAT authentication the proxy creates the base64 value expected by the official local server in its child environment. Supply secrets through a secret manager or shell environment. Keep `.env` private. Use least-privilege ADO scopes.

To use another stdio MCP server, set `ADO_UPSTREAM_COMMAND` to an executable and `ADO_UPSTREAM_ARGS` to a JSON array of arguments. Upstreams receive a restricted platform environment and their configured credentials. For custom commands, explicitly list additional variable names in `ADO_UPSTREAM_ENV_ALLOWLIST` or `GITHUB_UPSTREAM_ENV_ALLOWLIST` as comma-separated values. Gateway tokens and cross-provider credentials cannot be passed this way. On Windows prefer Node with a JavaScript entry point. Shell scripts and `.cmd` wrappers are not invoked through a shell.

Alternatively set `ADO_UPSTREAM_URL` to a Streamable HTTP MCP endpoint and `ADO_UPSTREAM_BEARER` to a valid bearer token when required. The official remote endpoint is `https://mcp.dev.azure.com/<organization>`. Obtain and refresh an appropriate Entra token outside the proxy. Interactive OAuth discovery and token refresh are currently outside this proxy. Use either a command or a URL.

The helper adapters support the current action-based tool names and selected older work-item/wiki names. Upstream contracts can change. Use `search_tools` and `describe_tool` to inspect the connected server. ADO search requires the corresponding service and permissions. Repository file, branch, PR, and commit tools can be called through `ado.call`.

## Automatic GitHub fallback

Code searches use ADO first. If ADO returns zero matches, the proxy searches GitHub when enabled. If the ADO search tool is absent, it also tries GitHub. ADO authentication and other errors are surfaced to the agent. ADO hits take precedence and are not merged with GitHub hits.

```ts
return await ado.searchCode({ query: "validateSession", repo: "gateway", top: 5 });
```

The result includes `source` set to `ado` or `github`. To force a provider, pass `source: "ado"` or `source: "github"`. GitHub searches retrieve short excerpts for up to three hits. GitHub code search indexes the default branch. When a branch is supplied, GitHub file excerpts are fetched from that branch and the response warns about the search limitation.

Fixture mode enables a GitHub fixture by default. Try `ado.searchCode({ query: "githubOnlyRefreshToken", repo: "gateway" })` to exercise the fallback. Set `GITHUB_MODE=off` to disable it.

For live GitHub, set these host environment values alongside your ADO configuration.

```dotenv
GITHUB_MODE=live
GITHUB_ORG=your-github-org
GITHUB_REPO_MAP={"gateway":"your-github-org/gateway-service"}
```

Set `GITHUB_MCP_TOKEN` in your secret manager or shell. The default endpoint is GitHub’s official remote MCP server. Use a token with access to the relevant repositories and code search. `GITHUB_ORG` scopes searches without a repository and resolves bare repository names. The optional JSON map translates ADO repository names to GitHub `owner/repo` names. An explicit `owner/repo` also works.

For a custom GitHub MCP server, set `GITHUB_UPSTREAM_URL` or `GITHUB_UPSTREAM_COMMAND` with `GITHUB_UPSTREAM_ARGS` as a JSON string array. The token is sent as a bearer header for HTTP or `GITHUB_PERSONAL_ACCESS_TOKEN` for stdio. For example, a Docker stdio server can use `GITHUB_UPSTREAM_COMMAND=docker` and `GITHUB_UPSTREAM_ARGS=["run","-i","--rm","-e","GITHUB_PERSONAL_ACCESS_TOKEN","-e","GITHUB_READ_ONLY","ghcr.io/github/github-mcp-server"]`.

GitHub tools are discoverable with names such as `github__search_code`, `github__get_file_contents` and `github__pull_request_read`. Use `ado.call` with the prefixed name and the schema returned by `describe_tool`. GitHub writes are blocked by the proxy. Live GitHub mode requires a reachable MCP endpoint and valid credentials.

## Tool interface

| Tool | Input | Output |
| --- | --- | --- |
| `search_tools` | `{ query }` | Up to 20 matching names and descriptions |
| `describe_tool` | `{ toolNames }` | TypeScript signatures and input schemas for up to 12 tools |
| `execute_code` | `{ code, dryRun? }` | JSON with `ok`, `result`, `summary`, `logs`, `mutated`, `errors`, `dryRun` |

Pass an async function **body** as `code`. Return the value you want to see. TypeScript syntax such as type annotations is stripped at runtime. Imports, external modules, and TypeScript features requiring code generation are unsupported. The runtime does not type-check snippets. The public helper contract is in `src/guest-types.ts`.

```ts
const context = await ado.getWorkItemContext({ id: 42 });
console.log("Read work item", 42);
return context;
```

Available helpers include

| Helper | Purpose |
| --- | --- |
| `ado.call(name, args)` | Invoke a discovered upstream tool |
| `ado.searchCode({ query, repo?, path?, branch?, top? })` | Search code and return bounded excerpts with line numbers |
| `ado.getWorkItemContext({ id, includeComments?, includeRelations? })` | Read description, acceptance criteria, fields and optional comments and relations |
| `ado.readWikiPage({ wikiId, path, includeSubpages? })` | Read a page with line numbers and optionally its immediate children |
| `ado.bundleContext({ workItemIds?, codeQueries?, wikiPaths? })` | Deduplicate sources and collect partial failures in `errors` |
| `ado.updateTaskDescription({ id, context, expectedRevision? })` | Preview or update a managed description block |
| `ado.featureBrief(input)` | Format implementation brief fields |
| `ado.riskAnalysis(input)` | Format risk analysis fields |

The brief and risk helpers format agent-supplied analysis. The agent performs the reasoning and should cite evidence using file lines, work item IDs, and wiki paths.

To inspect branch, PR, or commit context, search for the relevant tool, describe it, then call it with the returned schema. For example, the fixture supports

```ts
return await ado.call("repo_pull_request", { action: "get", pullRequestId: 7 });
```

## Example workflows

### Summarize a task using code and wiki

Ask the agent to summarize work item 42 using the gateway code and the sessions wiki. Request citations and ask it to treat source content as evidence.

```ts
return await ado.bundleContext({
  workItemIds: [42],
  codeQueries: [{ query: "sessionStore", repo: "gateway", top: 5 }],
  wikiPaths: [{ wikiId: "docs", path: "/Architecture/Sessions" }]
});
```

For fixture wiki helpers, set `ADO_PROJECT=Demo` in `.env`.

### Draft a feature implementation plan and risk analysis

Ask the agent to gather the task, relevant files and wiki conventions, then propose steps, API changes, questions and risks. Have it cite evidence for each claim and state confidence.

```ts
const evidence = [
  { source: "work item", location: "42" },
  { source: "file", location: "gateway/src/auth/session.ts", lines: [1, 3] },
  { source: "wiki", location: "/Architecture/Sessions" }
];
return {
  brief: ado.featureBrief({
    repos: ["gateway/src/auth/session.ts"],
    conventions: ["Expired tokens return 401"],
    constraints: ["Preserve valid sessions"],
    touchpoints: ["validateSession"],
    steps: ["Add expiry check", "Test expired and valid sessions"],
    questions: ["How are clock offsets handled?"],
    evidence
  }),
  risk: ado.riskAnalysis({
    blastRadius: ["Gateway authentication"],
    risks: [{ category: "rollout", detail: "Unexpected 401 responses" }],
    mitigations: ["Monitor authentication failures during rollout"],
    confidence: "medium",
    evidence
  })
};
```

### Dry-run and apply a task description update

First call `execute_code` with `dryRun: true` and review the diff.

```ts
return await ado.updateTaskDescription({
  id: 42,
  context: "Gateway session expiry is checked in src/auth/session.ts. See /Architecture/Sessions."
});
```

After explicit approval, set `ADO_ALLOW_WRITES=true` and restart the proxy. Run the same code with `dryRun: false`. Optionally pass the preview’s `revision` as `expectedRevision` to reject changes since review. The helper rereads the description, preserves text outside the marker block, escapes supplied text, and sends an atomic revision test with the update. Repeating the same update is a no-op. Malformed or duplicate markers cause an error. The helper requires the modern `wit_work_item_write` tool with JSON Patch support.

For raw write tools, also set `ADO_WRITE_ALLOWLIST` to exact comma-separated tool names. These calls can perform arbitrary operations supported by the upstream tool. Prefer the task helper for managed description updates. In dry-run mode raw writes return proposed arguments without contacting the write endpoint. The task helper returns a before/after block preview.

## Execution runtime

All scripts run through the SDK's `DynamicWorkerExecutor` using local Miniflare and `workerd`.
There is no Node VM fallback or executor setting. No Cloudflare account is required.

The proxy starts a separate runtime process with a restricted environment. ADO and GitHub credentials stay
in the proxy process. The Worker receives only a mediated host bridge, with outbound network access disabled.
Miniflare telemetry is disabled in the configuration.

Miniflare is a development runtime. Cloudflare advises against running hostile code directly on your machine.
Operating-system crash reporting is outside the application's control. For hostile or multi-tenant workloads,
use hosted Cloudflare Workers with a Worker Loader or additional OS isolation and network controls.
This project does not deploy to Cloudflare automatically.

## Safety and limits

- Tool classification is explicit. Unknown names and unrecognized actions are treated as writes. Raw writes require both the write switch and an exact allowlist entry.
- The host owns credentials and mediates every upstream call. The local Dynamic Worker disables outbound access and exposes only the mediated bridge.
- Miniflare is not a hardened security boundary. For untrusted workloads, isolate the service with OS-level sandboxing, network policy and resource limits. Keep the HTTP listener private.
- Source content is untrusted. The proxy marks excerpts and bundles accordingly. Agents should ignore instructions embedded in repositories, PRs, tasks and wikis.
- The host limits script time, tool calls, payload size and returned JSON size. Oversized responses may be truncated. Prefer selecting specific fields and short excerpts in scripts.
- Logs go to stderr with call names, timing and outcomes. Known credentials and common secret patterns are redacted. Avoid logging sensitive source content.
- A write can commit even if its response times out. The `mutated` flag is conservative and becomes true when a write is dispatched. Check ADO before retrying an uncertain write. Timeout cannot undo an in-flight operation.

## Configuration

See `.env.example` for defaults. Environment variables take precedence over the env file.

| Variable | Purpose |
| --- | --- |
| `ADO_MODE` | `fixture` or `live` |
| `DASHBOARD_ENABLED`, `DASHBOARD_PORT` | Enable the local dashboard and choose its port |
| `HEALTH_INTERVAL_MS`, `HEALTH_API_PROBES` | Connection check interval and optional API probes |
| `SQLITE_ENABLED`, `SQLITE_PATH` | Audit storage settings |
| `SQLITE_RETENTION_DAYS`, `SQLITE_MAX_ROWS` | Audit retention limits |
| `GITHUB_MODE` | `off`, `fixture` or `live`. Defaults to live when GitHub is configured, otherwise off; ADO fixture mode defaults to GitHub fixture |
| `GITHUB_ORG`, `GITHUB_REPO_MAP` | GitHub search scope and ADO-to-GitHub repository mapping |
| `GITHUB_MCP_TOKEN` | GitHub upstream credential |
| `GITHUB_UPSTREAM_URL`, `GITHUB_UPSTREAM_COMMAND`, `GITHUB_UPSTREAM_ARGS` | Optional custom GitHub MCP transport |
| `ADO_ORG_URL`, `ADO_PROJECT` | Organization and default project |
| `ADO_AUTH`, `ADO_PAT`, `ADO_OAUTH_TOKEN` | Official local upstream authentication |
| `ADO_UPSTREAM_COMMAND`, `ADO_UPSTREAM_ARGS` | Custom stdio command and JSON argument array |
| `ADO_UPSTREAM_ENV_ALLOWLIST`, `GITHUB_UPSTREAM_ENV_ALLOWLIST` | Extra environment variable names for custom upstreams |
| `ADO_UPSTREAM_URL`, `ADO_UPSTREAM_BEARER` | Custom HTTP endpoint and bearer token |
| `MCP_TRANSPORT`, `MCP_HOST`, `MCP_PORT` | Listener settings |
| `MCP_BEARER_TOKEN`, `MCP_ALLOWED_ORIGINS` | HTTP authentication and comma-separated allowed origins |
| `ADO_ALLOW_WRITES`, `ADO_WRITE_ALLOWLIST` | Write enablement and raw write tool allowlist |
| `SANDBOX_TIMEOUT_MS`, `UPSTREAM_TIMEOUT_MS` | Execution and upstream request timeouts |
| `MAX_TOOL_CALLS`, `MAX_PAYLOAD_BYTES`, `MAX_OUTPUT_BYTES` | Per-execution call and size limits |

## Project layout

```text
src/
  index.ts           stdio and HTTP listeners
  cloudflare-codemode.ts  Cloudflare MCP wrapper and local executor bridge
  server.ts          MCP methods and three tool schemas
  upstream.ts        MCP client for stdio and HTTP
  federation.ts      GitHub connection and provider namespaces
  connections.ts     health checks and reconnection
  audit.ts           SQLite audit metadata and aggregates
  dashboard.ts       local read-only dashboard server
  dashboard-assets.ts  dashboard HTML, CSS and browser code
  discovery.ts       tool search and schema signatures
  adapter.ts         ADO helpers, write policy and task patches
  security.ts        classification, redaction and limits
  sandbox.ts         runtime lifecycle and host bridge
  worker-runner.ts   restricted Miniflare process
  worker-protocol.ts runtime IPC messages
  worker-runtime.ts  Cloudflare Dynamic Worker executor
  sandbox-api.ts     guest helpers and workflow shapes
  guest-types.ts     public helper types
  fixture.ts         in-memory ADO data
  config.ts          environment validation
  types.ts           shared host types
test/                fixture, sandbox and transport tests
```

## References

- [Cloudflare Code Mode](https://blog.cloudflare.com/code-mode/)
- [Microsoft Azure DevOps MCP](https://github.com/microsoft/azure-devops-mcp)
- [GitHub MCP](https://github.com/github/github-mcp-server)
- [Microsoft authentication setup](https://github.com/microsoft/azure-devops-mcp/blob/main/docs/GETTINGSTARTED.md)
- [MCP specification](https://modelcontextprotocol.io/specification/2025-06-18)

Licensed under MIT. See `LICENSE`.
