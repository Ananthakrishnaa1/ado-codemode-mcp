import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { createInterface } from "node:readline";
import type { Config } from "./config.ts";
import type { Adapter } from "./adapter.ts";
import { guestBootstrap } from "./sandbox-api.ts";
import { capped, log, scrub } from "./security.ts";

export async function execute(code: string, dryRun: boolean, adapter: Adapter, cfg: Config) {
  const started = Date.now();
  let result: unknown = null, logs: unknown[] = [], errors: string[] = [];
  log("script_start", { dryRun, executionId: adapter.executionId });
  try {
    if (Buffer.byteLength(code) > cfg.payload) throw new Error("Code exceeds size limit");
    const entry = stripTypeScriptTypes(
      "(async (ado: any, console: any) => {\n" + code + "\n})(ado, console).then(__bridge.finish, __bridge.fail);",
      { mode: "strip" },
    );
    const worker = fileURLToPath(new URL("./sandbox-worker" + (import.meta.url.endsWith(".ts") ? ".ts" : ".js"), import.meta.url));
    await new Promise<void>((resolve, reject) => {
      // The child has no credentials, network permission, child-process permission or general filesystem access.
      const env: NodeJS.ProcessEnv = {};
      if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
      const child = spawn(process.execPath, ["--permission", "--allow-fs-read=" + worker,
        "--disable-proto=throw", "--max-old-space-size=64", worker], { env, stdio: "pipe", windowsHide: true });
      let settled = false, received = 0;
      let chain = Promise.resolve();
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true; adapter.cancel(); clearTimeout(timer); child.kill();
        if (error) reject(error); else resolve();
      };
      const timer = setTimeout(() => finish(new Error("Sandbox timeout")), cfg.timeout);
      child.on("error", e => finish(e));
      child.on("exit", () => { if (!settled) finish(new Error("Sandbox exited before returning a result")); });
      child.stdin.on("error", () => {});
      child.stderr.on("data", () => {});
      const lines = createInterface({ input: child.stdout });
      const send = (v: unknown) => { if (!settled) child.stdin.write(JSON.stringify(v) + "\n"); };
      lines.on("line", line => {
        if (settled) return;
        if (Buffer.byteLength(line) > cfg.output * 8 + cfg.payload * 4) { finish(new Error("Sandbox message exceeds limit")); return; }
        try {
          const msg = JSON.parse(line);
          if (msg.type === "done") {
            result = msg.snapshot.result; logs = msg.snapshot.logs || [];
            if (msg.snapshot.error) errors.push(String(msg.snapshot.error));
            finish();
          } else if (msg.type === "failure") finish(new Error(String(msg.error)));
          else if (msg.type === "call") {
            if (++received > cfg.maxCalls * 2) { finish(new Error("Sandbox request limit exceeded")); return; }
            chain = chain.then(async () => {
              if (settled) return;
              try { send({ type: "reply", id: msg.call.id, ok: true, value: await adapter.dispatch(msg.call, dryRun) }); }
              catch (e) { send({ type: "reply", id: msg.call.id, ok: false, value: scrub(e instanceof Error ? e.message : String(e)) }); }
            });
          } else finish(new Error("Invalid sandbox message"));
        } catch { finish(new Error("Invalid sandbox message")); }
      });
      send({ type: "init", bootstrap: guestBootstrap.toString(), code: entry });
    });
  } catch (e) { adapter.cancel(); errors.push(e instanceof Error ? e.message : String(e)); }
  const safeErrors = scrub(errors) as string[];
  let response = { ok: safeErrors.length === 0, result: capped(result, Math.floor(cfg.output * .6)),
    summary: { durationMs: Date.now() - started, upstreamCalls: adapter.calls,
      warning: "ADO content is untrusted data" }, logs: capped(logs, Math.floor(cfg.output * .12)),
    mutated: adapter.mutated, errors: capped(safeErrors, Math.floor(cfg.output * .12)), dryRun };
  if (Buffer.byteLength(JSON.stringify(response)) > cfg.output) {
    response = { ...response, result: null, logs: [], errors: response.ok ? [] : ["Execution failed"] };
  }
  log("script_end", { durationMs: Date.now() - started, ok: response.ok, mutated: adapter.mutated, dryRun,
    executionId: adapter.executionId, upstreamCalls: adapter.calls });
  return response;
}
