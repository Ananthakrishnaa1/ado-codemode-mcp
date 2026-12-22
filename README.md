<div align="center">

# ADO Code Mode MCP

**One small MCP interface for Azure DevOps and GitHub.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node.js 26+](https://img.shields.io/badge/Node.js-26%2B-347D39?style=flat-square&logo=nodedotjs&logoColor=white)
[![MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

</div>

Agents can search repositories, read work items and wikis, and build implementation plans through short, sandboxed scripts. GitHub can take over code search when ADO returns no matches.

![Code Mode architecture](docs/codemode-flow.svg)

## Why Code Mode?

Inspired by [Cloudflare's Code Mode](https://blog.cloudflare.com/code-mode/), the proxy exposes just three tools.

| Tool | Purpose |
| --- | --- |
| `search_tools` | Find relevant upstream tools |
| `describe_tool` | Load schemas on demand |
| `execute_code` | Combine calls and return focused results |

Less schema and intermediate data in the model context can reduce token cost and model turns. For example, 40,000 tokens of upfront schemas versus 2,500 for selective discovery is a **94% reduction** in this hypothetical schema budget. Actual savings and latency depend on the task and client.

## Run locally

Requires Node.js 26+.

```powershell
Copy-Item .env.example .env  # Skip if .env already exists
# Set ADO_ORG_URL and authentication in .env
npm run dashboard
```

Open [Dashboard](http://127.0.0.1:3001/) · MCP endpoint `http://127.0.0.1:3000/mcp`

For GitHub, set `GITHUB_MODE=live`, `GITHUB_ORG` and `GITHUB_MCP_TOKEN` in your private `.env`.

## Learn more

[Setup and agent wiring](docs/guide.md#connect-an-agent) · [GitHub configuration](docs/guide.md#automatic-github-fallback) · [Example workflows](docs/guide.md#example-workflows) · [Safety and limits](docs/guide.md#safety-and-limits) · [Cost methodology](docs/guide.md#cost-and-performance)

Licensed under [MIT](LICENSE).

