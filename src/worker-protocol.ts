export type Snapshot = { result?: unknown; logs?: string[]; error?: string | null };

export type HostMessage =
  | { type: "execute"; id: string; code: string; timeout: number; maxCalls: number }
  | { type: "host_result"; id: string; ok: true; value: unknown }
  | { type: "host_result"; id: string; ok: false; error: string }
  | { type: "shutdown" };

export type RunnerMessage =
  | { type: "ready" }
  | { type: "startup_error" }
  | { type: "result"; id: string; snapshot: Snapshot }
  | { type: "host_call"; id: string; sessionId: string; call: unknown };
