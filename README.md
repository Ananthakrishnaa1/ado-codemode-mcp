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

```mermaid
flowchart TD
    subgraph Runtime["Local Miniflare / workerd"]
        Runner["DynamicWorkerExecutor"] --> Guest["Dynamic Worker"]
    end
    Agent["Copilot / MCP agent"] --> Proxy["Local MCP proxy"]
    Proxy --> Runner
    Guest --> Bridge["Host tool bridge"]
    Bridge --> ADO["Azure DevOps MCP"]
    Bridge --> GitHub["GitHub MCP"]
    Proxy --> Audit["SQLite audit log"]
    Proxy --> Dashboard
    Dashboard["Local dashboard"] --> Audit
```

The host owns credentials and authorizes tool calls. Generated code runs in the Worker with outbound networking disabled. Live ADO and GitHub requests use the host connection.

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
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `ADO_ORG_URL` and `ADO_AUTH` in your private `.env`. Copy the generated value into `MCP_BEARER_TOKEN`. HTTP requires a random token of at least 32 characters, including on localhost. The dashboard command starts HTTP mode.

```dotenv
ADO_ORG_URL=https://dev.azure.com/<organization>
ADO_AUTH=interactive
MCP_BEARER_TOKEN=<generated-token>
```

```powershell
npm run dashboard
```

Open [Dashboard](http://127.0.0.1:3001/) · MCP endpoint `http://127.0.0.1:3000/mcp`

For GitHub, set `GITHUB_MODE=live`, `GITHUB_ORG` and `GITHUB_MCP_TOKEN` in your private `.env`.

## Security setup

- The official ADO MCP is pinned in the lockfile and launched from the local installation.
- Upstream processes receive a restricted environment. Use `ADO_UPSTREAM_ENV_ALLOWLIST` or `GITHUB_UPSTREAM_ENV_ALLOWLIST` for additional variables needed by custom commands.
- HTTP clients must send `Authorization: Bearer <generated-token>`. Keep the token private and use the same value as `MCP_BEARER_TOKEN`.
- For stdio clients, run `npm start` with `MCP_TRANSPORT=stdio`. Set `DASHBOARD_ENABLED=true` to also show the dashboard.
- Writes are disabled by default. Use dry runs and enable writes only when needed.

The local dashboard is read-only and accessible to local users. Keep the HTTP listener on loopback for local use.

## Learn more

[Setup and agent wiring](docs/guide.md#connect-an-agent) · [GitHub configuration](docs/guide.md#automatic-github-fallback) · [Example workflows](docs/guide.md#example-workflows) · [Safety and limits](docs/guide.md#safety-and-limits) · [Cost methodology](docs/guide.md#cost-and-performance)

Licensed under [MIT](LICENSE).

