<div align="center">

# ADO Code Mode MCP

**One small MCP interface for Azure DevOps and GitHub, powered by Cloudflare Code Mode.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js 26+](https://img.shields.io/badge/Node.js-26%2B-347D39?style=flat-square&logo=nodedotjs&logoColor=white)
[![MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

</div>

## `@cloudflare/codemode`

LLMs are better at writing code than calling tools — they've seen millions of lines of real-world code but only contrived tool-calling examples.

## Architecture

![Local Code Mode architecture](docs/codemode-flow.svg)

The host owns credentials and authorizes tool calls. Generated code runs in the Worker with outbound networking disabled. Live ADO and GitHub requests use the host connection.

## Governance

The host uses the [Microsoft Agent Governance Toolkit](https://github.com/microsoft/agent-governance-toolkit) TypeScript policy engine to check each upstream tool call. The green box shows the policy check.

![Microsoft governance policy at the host tool boundary](docs/guardrails-architecture.svg)

The [default policy](policies/default.json) allows classified reads, work-item update previews and task-description updates through the safe helper when writes are enabled. Live raw writes, deletes and GitHub writes are blocked by default. Decisions and rule names are recorded in SQLite without tool arguments.

The bundled policy loads automatically. To select it explicitly in `.env`, use the following and restart the proxy.

```dotenv
GOVERNANCE_POLICY_PATH=policies/default.json
```

Task-description updates also require `ADO_ALLOW_WRITES=true`. The helper preserves human notes and checks the work-item revision. Raw writes require a separately edited policy and `ADO_WRITE_ALLOWLIST`. Invalid policy files stop startup.

The SDK evaluates tool actions locally. It does not validate generated JavaScript or provide human approval. Cloudflare handles execution isolation. The Microsoft SDK is pinned to a public preview release.

## Why Code Mode?

Inspired by [Cloudflare's Code Mode](https://blog.cloudflare.com/code-mode/), the proxy exposes just three tools.
It uses Cloudflare's `DynamicWorkerExecutor` through local Miniflare. No Cloudflare account is required.
See the [runtime guide](docs/guide.md#execution-runtime) for local Dynamic Worker limitations.

| Tool | Purpose |
| --- | --- |
| `search_tools` | Find relevant upstream tools |
| `describe_tool` | Load schemas on demand |
| `execute_code` | Combine calls and return focused results |

Less schema and intermediate data in the model context can reduce token cost and model turns. For example, 40,000 tokens of upfront schemas versus 2,500 for selective discovery is a **94% reduction** in this hypothetical schema budget. Actual savings and latency depend on the task and client.

## Run locally

Requires Node.js 26+.

```powershell
npm ci
Copy-Item .env.example .env  # Skip if .env already exists
```

Set `ADO_ORG_URL` and `ADO_AUTH` in your private `.env`. For example, to use an existing Azure CLI login:

```dotenv
ADO_ORG_URL=https://dev.azure.com/<organization>
ADO_AUTH=azcli
```

Run `az login` first if you are not signed in. Other authentication options are described in [the setup guide](docs/guide.md#connect-an-agent).

```powershell
npm run dashboard
```

Open [Dashboard](http://127.0.0.1:3001/). The local MCP endpoint is `http://127.0.0.1:3000/mcp`.

For GitHub, set `GITHUB_MODE=live`, `GITHUB_ORG` and `GITHUB_MCP_TOKEN` in your private `.env`.

## Security setup

- The official ADO MCP is pinned in the lockfile and launched from the local installation.
- The project pins patched transitive dependencies through npm overrides for MSAL and js-yaml. MSAL crosses a major version from the ADO server's declared range, so prefer `ADO_AUTH=azcli` or a scoped `ADO_AUTH=pat` until upstream supports the newer version. Recheck the overrides when updating upstream packages.
- Upstream processes receive a restricted environment. Use `ADO_UPSTREAM_ENV_ALLOWLIST` or `GITHUB_UPSTREAM_ENV_ALLOWLIST` for additional variables needed by custom commands.
- Local HTTP clients need no MCP token. HTTP binds to loopback only.
- For stdio clients, run `npm start` with `MCP_TRANSPORT=stdio`. Set `DASHBOARD_ENABLED=true` to also show the dashboard.
- Writes are disabled by default. Use dry runs and enable writes only when needed.

The local dashboard is read-only and accessible to local users. Keep the HTTP listener on loopback for local use.

## Connect VS Code Copilot

1. Open the project in VS Code and create `.vscode/mcp.json`.
2. Add the configuration below.
3. Open Copilot Chat in Agent mode.
4. Run **MCP: List Servers**, start `ado-code-mode` if needed, and approve the server and its tools when prompted.

If VS Code says to send a message first, send a message in Copilot Chat and retry starting the server.

```json
{
  "servers": {
    "ado-code-mode": {
      "type": "stdio",
      "command": "node",
      "args": [
        "--env-file-if-exists=${workspaceFolder}/.env",
        "${workspaceFolder}/src/index.ts"
      ],
      "env": {
        "MCP_TRANSPORT": "stdio",
        "DASHBOARD_ENABLED": "false"
      }
    }
  }
}
```

Use absolute paths to this project if you open a different workspace.

### Connect to a running dashboard instance

If `npm run dashboard` is already running, use this HTTP configuration instead. No MCP token is required.

```json
{
  "servers": {
    "ado-code-mode": {
      "type": "http",
      "url": "http://127.0.0.1:3000/mcp"
    }
  }
}
```

Restart the dashboard and the VS Code MCP server after changing the configuration. Port 3001 is the dashboard; port 3000 is the MCP endpoint.

See the [VS Code MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) for other options.

## Learn more

[Setup and agent wiring](docs/guide.md#connect-an-agent) · [GitHub configuration](docs/guide.md#automatic-github-fallback) · [Example workflows](docs/guide.md#example-workflows) · [Safety and limits](docs/guide.md#safety-and-limits) · [Cost methodology](docs/guide.md#cost-and-performance)

Licensed under [MIT](LICENSE).

