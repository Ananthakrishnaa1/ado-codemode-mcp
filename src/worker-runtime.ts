import { DynamicWorkerExecutor } from "@cloudflare/codemode";
import { guestBootstrap } from "./sandbox-api.ts";

interface WorkerEnv {
  LOADER: unknown;
  HOST: { fetch(request: Request): Promise<Response> };
  ACCESS_KEY: string;
}

// This trusted Worker owns the host binding. Generated code runs in a separate
// Dynamic Worker with no outbound network and no host bindings.
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (request.method !== "POST" || request.headers.get("x-access-key") !== env.ACCESS_KEY)
      return new Response("Forbidden", { status: 403 });
    try {
      const input = await request.json() as { id: string; code: string; timeout: number; maxCalls: number };
      const executor = new DynamicWorkerExecutor({
        loader: env.LOADER as never, timeout: input.timeout, globalOutbound: null,
        limits: { cpuMs: input.timeout, subRequests: Math.min(1000, input.maxCalls * 4 + 20) },
      });
      const program = "async () => {\n(" + guestBootstrap.toString() + ")();\n" +
        "const process = undefined, require = undefined, Buffer = undefined, module = undefined, fetch = undefined;\n" +
        "let done = false, value = null, error = null;\n" +
        "Promise.resolve().then(() => (" + input.code + ")()).then(v => { value = v ?? null; done = true; }, e => { error = String(e); done = true; });\n" +
        "while (!done) {\n" +
        "  const calls = __bridge.take();\n" +
        "  if (!calls.length) { await new Promise(r => setTimeout(r, 1)); continue; }\n" +
        "  await Promise.all(calls.map(async call => {\n" +
        "    try { const result = await codemode.dispatch(call); __bridge.reply(call.id, true, result); }\n" +
        "    catch (e) { __bridge.reply(call.id, false, String(e)); }\n" +
        "  }));\n" +
        "}\nreturn { result: value, error, logs: __bridge.snapshot().logs };\n}";
      const result = await executor.execute(program, [{
        name: "codemode",
        fns: { dispatch: async (...args: unknown[]) => {
          const response = await env.HOST.fetch(new Request("http://host/dispatch", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: input.id, call: args[0] }),
          }));
          const body = await response.json() as { ok: boolean; value?: unknown; error?: string };
          if (!body.ok) throw new Error(body.error || "Host call failed");
          return body.value;
        } },
      }]);
      if (result.error) return Response.json({ error: result.error });
      return Response.json(result.result);
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : String(error) });
    }
  },
};

