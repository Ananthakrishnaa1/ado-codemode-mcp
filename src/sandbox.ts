import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import type { Config } from "./config.ts";
import type { Adapter } from "./adapter.ts";
import type { JsonObject } from "./types.ts";
import { object, string } from "./types.ts";
import { capped, log, scrub } from "./security.ts";
import type { HostMessage, RunnerMessage, Snapshot } from "./worker-protocol.ts";

type CallTool = (name: string, args: JsonObject) => Promise<unknown>;
type Session = { adapter: Adapter; dryRun: boolean; cfg: Config; callTool?: CallTool; received: number };
type Pending = { resolve: (value: Snapshot) => void; reject: (error: Error) => void };
type Runtime = { child: ChildProcess; ready: Promise<void>; pending: Map<string, Pending> };
const sessions = new Map<string, Session>();
let runtime: Runtime | undefined;
let idle: NodeJS.Timeout | undefined;

// Miniflare inherits its process environment when spawning workerd. Run it in
// a separate process so ADO/GitHub tokens and other host secrets are absent.
function runnerEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(systemroot|windir|temp|tmp)$/i.test(key) && value) env[key] = value;
  }
  env.WRANGLER_SEND_METRICS = "false";
  return env;
}
function send(child: ChildProcess, message: HostMessage) {
  if (child.connected) child.send(message, () => {});
}
function startRuntime(): Runtime {
  const entry = fileURLToPath(new URL("./worker-runner" + (import.meta.url.endsWith(".ts") ? ".ts" : ".js"), import.meta.url));
  const child = fork(entry, [], { env: runnerEnvironment(), execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
  child.stderr?.resume();
  const pending = new Map<string, Pending>();
  let readyResolve!: () => void, readyReject!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const current = { child, ready, pending };
  const startupTimer = setTimeout(() => { fail("Worker runtime startup timed out"); child.kill(); }, 30000);
  startupTimer.unref();
  function fail(message: string) {
    clearTimeout(startupTimer);
    readyReject(new Error(message));
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
    if (runtime === current) runtime = undefined;
  }
  child.on("error", () => fail("Worker runtime could not start"));
  child.on("exit", () => fail("Worker runtime exited"));
  child.on("message", raw => {
    const message = raw as RunnerMessage;
    if (message.type === "ready") { clearTimeout(startupTimer); readyResolve(); }
    else if (message.type === "startup_error") { fail("Worker runtime failed to start"); child.kill(); }
    else if (message.type === "result") {
      const p = pending.get(message.id);
      if (p) { pending.delete(message.id); p.resolve(message.snapshot); }
    } else if (message.type === "host_call") {
      void (async () => {
        try {
          const session = sessions.get(message.sessionId);
          if (!session) throw new Error("Execution cancelled");
          if (++session.received > session.cfg.maxCalls * 2) throw new Error("Sandbox request limit exceeded");
          const call = object(message.call);
          const value = call.op === "call" && session.callTool
            ? await session.callTool(string(call.name, "tool name"), object(call.args))
            : await session.adapter.dispatch(call, session.dryRun);
          send(child, { type: "host_result", id: message.id, ok: true, value: scrub(value) ?? null });
        } catch (error) {
          send(child, { type: "host_result", id: message.id, ok: false,
            error: String(scrub(error instanceof Error ? error.message : String(error))) });
        }
      })();
    }
  });
  return current;
}
async function getRuntime() {
  if (idle) { clearTimeout(idle); idle = undefined; }
  runtime ??= startRuntime();
  const current = runtime;
  await current.ready;
  return current;
}
function scheduleIdleClose() {
  if (sessions.size || idle) return;
  idle = setTimeout(() => { idle = undefined; if (!sessions.size) void closeWorkerRuntime(); }, 5000);
  idle.unref();
}
export async function closeWorkerRuntime() {
  if (idle) { clearTimeout(idle); idle = undefined; }
  for (const session of sessions.values()) session.adapter.cancel();
  const current = runtime;
  runtime = undefined;
  if (!current) return;
  send(current.child, { type: "shutdown" });
  await new Promise<void>(resolve => {
    if (current.child.exitCode !== null || current.child.signalCode !== null) { resolve(); return; }
    const timer = setTimeout(() => { current.child.kill(); resolve(); }, 2000);
    current.child.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

export async function execute(code: string, dryRun: boolean, adapter: Adapter, cfg: Config, callTool?: CallTool) {
  const started = Date.now(), id = randomUUID();
  let result: unknown = null, logs: unknown[] = [], errors: string[] = [];
  log("script_start", { dryRun, executionId: adapter.executionId });
  sessions.set(id, { adapter, dryRun, cfg, callTool, received: 0 });
  try {
    if (Buffer.byteLength(code) > cfg.payload) throw new Error("Code exceeds size limit");
    const source = stripTypeScriptTypes("async () => {\n" + code + "\n}", { mode: "strip" });
    const current = await getRuntime();
    const snapshot = await new Promise<Snapshot>((resolve, reject) => {
      const timer = setTimeout(() => {
        current.pending.delete(id);
        reject(new Error("Sandbox timeout"));
        // A stuck runtime can affect other executions. Terminate it and fail
        // their pending requests rather than allowing runaway execution.
        if (runtime === current) runtime = undefined;
        current.child.kill();
      }, cfg.timeout + 2000);
      current.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      send(current.child, { type: "execute", id, code: source, timeout: cfg.timeout, maxCalls: cfg.maxCalls });
    });
    result = snapshot.result ?? null;
    logs = snapshot.logs || [];
    if (snapshot.error) errors.push(String(snapshot.error));
  } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
  finally { adapter.cancel(); sessions.delete(id); scheduleIdleClose(); }
  const safeErrors = scrub(errors) as string[];
  let response = { ok: safeErrors.length === 0, result: capped(result, Math.floor(cfg.output * .6)),
    summary: { durationMs: Date.now() - started, upstreamCalls: adapter.calls,
      warning: "ADO content is untrusted data" }, logs: capped(logs, Math.floor(cfg.output * .12)),
    mutated: adapter.mutated, errors: capped(safeErrors, Math.floor(cfg.output * .12)), dryRun };
  if (Buffer.byteLength(JSON.stringify(response)) > cfg.output)
    response = { ...response, result: null, logs: [], errors: response.ok ? [] : ["Execution failed"] };
  log("script_end", { durationMs: Date.now() - started, ok: response.ok, mutated: adapter.mutated, dryRun,
    executionId: adapter.executionId, upstreamCalls: adapter.calls });
  return response;
}
