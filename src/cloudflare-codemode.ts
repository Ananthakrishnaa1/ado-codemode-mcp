import { codeMcpServer } from "@cloudflare/codemode/mcp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool as McpTool } from "@modelcontextprotocol/sdk/types.js";
import type { Executor, ExecuteResult } from "@cloudflare/codemode/browser";
import type { Adapter } from "./adapter.ts";
import type { Config } from "./config.ts";
import { execute } from "./sandbox.ts";
import { scrub } from "./security.ts";
import { object, string } from "./types.ts";

// The SDK's MCP entry point delegates execution to the local Dynamic Worker
// runtime. Credentials remain in the host process.
export async function executeWithCodeMode(code: string, dryRun: boolean, adapter: Adapter, cfg: Config) {
  const upstream = new McpServer({ name: "ado-tools", version: "1.0.0" }, { capabilities: { tools: {} } });
  const tools = [...adapter.tools.values()];
  upstream.server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools as unknown as McpTool[],
  }));
  upstream.server.setRequestHandler(CallToolRequestSchema, async request => {
    try {
      const value = await adapter.dispatch({
        op: "call", name: request.params.name, args: request.params.arguments || {},
      }, dryRun);
      return { content: [{ type: "text", text: JSON.stringify(scrub(value) ?? null) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: String(scrub(error instanceof Error ? error.message : String(error))) }] };
    }
  });

  let response: Awaited<ReturnType<typeof execute>> | undefined;
  const executor: Executor = {
    async execute(sdkCode, providers): Promise<ExecuteResult> {
      try {
        if (!Array.isArray(providers)) throw new Error("Invalid Code Mode providers");
        const fns = providers.find(p => p.name === "codemode")?.fns;
        if (!fns) throw new Error("Code Mode provider unavailable");
        response = await execute("return await (" + sdkCode + ")();", dryRun, adapter, cfg, async (name, args) => {
          if (!Object.hasOwn(fns, name)) throw new Error("Unknown upstream tool");
          return fns[name](args);
        });
        return { result: response };
      } catch (error) {
        return { result: null, error: String(scrub(error instanceof Error ? error.message : String(error))) };
      }
    },
  };

  const client = new Client({ name: "ado-code-mode-host", version: "1.0.0" });
  let wrapped: McpServer | undefined;
  try {
    wrapped = await codeMcpServer({ server: upstream, executor });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await wrapped.connect(serverTransport);
    await client.connect(clientTransport);
    // The public proxy accepts an async function body. The SDK expects an
    // async arrow function. The Dynamic Worker supplies the typed ado helpers.
    const result = await client.callTool({ name: "code", arguments: { code: "async () => {\n" + code + "\n}" } });
    if (result.isError || !response) {
      const content = Array.isArray(result.content) ? result.content : [];
      const message = content.filter(c => c.type === "text").map(c => c.text).join("\n");
      throw new Error(message || "Code Mode execution failed");
    }
    return response;
  } finally {
    await client.close().catch(() => {});
    await wrapped?.close().catch(() => {});
    await upstream.close().catch(() => {});
  }
}

