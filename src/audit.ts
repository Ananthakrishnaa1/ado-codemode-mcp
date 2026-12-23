import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { Config } from "./config.ts";
import { safeAction } from "./security.ts";

export interface AuditEvent {
  time: string; event: string; provider: string; tool: string | null;
  kind: string | null; action: string | null;
  executionId: string | null;
  policyRule: string | null;
  durationMs: number | null; ok: number | null; mutated: number | null;
  dryRun: number | null; calls: number | null; count: number | null; status: string | null;
}
function eventFrom(entry: Record<string, unknown>): AuditEvent | undefined {
  const event = String(entry.event || "");
  if (!["script_start", "script_end", "upstream_call", "policy_decision", "partial_batch_failure", "connection_status"].includes(event)) return;
  const tool = ["upstream_call", "policy_decision"].includes(event) && typeof entry.name === "string" ? entry.name.slice(0, 160) : null;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : null;
  const bool = (v: unknown) => typeof v === "boolean" ? Number(v) : null;
  const provider = tool ? (tool.startsWith("github__") ? "github" : "ado") :
    entry.provider === "ado" || entry.provider === "github" ? entry.provider : "proxy";
  return { time: String(entry.time || new Date().toISOString()), event, provider, tool,
    kind: tool && (entry.kind === "read" || entry.kind === "write") ? entry.kind : null,
    action: tool ? safeAction(entry.action) : null,
    policyRule: event === "policy_decision" && typeof entry.policyRule === "string" &&
      /^[a-zA-Z0-9_.-]{1,80}$/.test(entry.policyRule) ? entry.policyRule : null,
    executionId: typeof entry.executionId === "string" && /^[a-f0-9-]{36}$/.test(entry.executionId) ? entry.executionId : null,
    durationMs: num(entry.durationMs), ok: bool(entry.ok), mutated: bool(entry.mutated),
    dryRun: bool(entry.dryRun), calls: num(entry.upstreamCalls), count: num(entry.count),
    status: typeof entry.status === "string" && (event === "policy_decision"
      ? ["allow", "deny", "preview"].includes(entry.status)
      : ["connecting", "connected", "degraded", "disabled"].includes(entry.status)) ? entry.status : null };
}
export class AuditStore {
  private db?: DatabaseSync;
  private insert?: StatementSync;
  private cfg: Config;
  private memory: AuditEvent[] = [];
  private writes = 0;
  private failed = false;
  constructor(cfg: Config) { this.cfg = cfg; }
  async open() {
    if (!this.cfg.sqliteEnabled) return;
    const { DatabaseSync } = await import("node:sqlite");
    const path = this.cfg.sqlitePath === ":memory:" ? ":memory:" : resolve(this.cfg.sqlitePath);
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; " +
      "CREATE TABLE IF NOT EXISTS audit_events (id INTEGER PRIMARY KEY, time TEXT NOT NULL, event TEXT NOT NULL, " +
      "provider TEXT NOT NULL, tool TEXT, duration_ms INTEGER, ok INTEGER, mutated INTEGER, dry_run INTEGER, " +
      "calls INTEGER, count INTEGER, status TEXT, execution_id TEXT, kind TEXT, action TEXT) STRICT; " +
      "CREATE INDEX IF NOT EXISTS audit_time ON audit_events(time);");
    const columns = this.db.prepare("PRAGMA table_info(audit_events)").all();
    for (const column of ["execution_id", "kind", "action", "policy_rule"])
      if (!columns.some(row => row.name === column)) this.db.exec("ALTER TABLE audit_events ADD COLUMN " + column + " TEXT");
    this.insert = this.db.prepare("INSERT INTO audit_events (time,event,provider,tool,duration_ms,ok,mutated,dry_run,calls,count,status,execution_id,kind,action,policy_rule) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    this.prune();
  }
  private prune() {
    if (!this.db) return;
    const cutoff = new Date(Date.now() - this.cfg.retentionDays * 86400000).toISOString();
    this.db.prepare("DELETE FROM audit_events WHERE time < ?").run(cutoff);
    this.db.prepare("DELETE FROM audit_events WHERE id NOT IN (SELECT id FROM audit_events ORDER BY id DESC LIMIT ?)").run(this.cfg.maxLogRows);
  }
  record(entry: Record<string, unknown>) {
    const e = eventFrom(entry);
    if (!e) return;
    this.memory.unshift(e);
    if (this.memory.length > 200) this.memory.pop();
    if (!this.insert || this.failed) return;
    try {
      this.insert.run(e.time, e.event, e.provider, e.tool, e.durationMs, e.ok, e.mutated, e.dryRun, e.calls, e.count, e.status, e.executionId, e.kind, e.action, e.policyRule);
      if (++this.writes % 100 === 0) this.prune();
    } catch {
      this.failed = true;
      process.stderr.write('{"event":"audit_storage_failed","message":"SQLite logging disabled after a write failure"}\n');
    }
  }
  get storageStatus() { return this.failed ? "degraded" : this.db ? "sqlite" : "memory"; }
  recent(limit = 50, includeAllowedDecisions = true): AuditEvent[] {
    limit = Math.max(1, Math.min(200, limit));
    if (!this.db || this.failed) return this.memory.filter(e => includeAllowedDecisions || e.event !== "policy_decision" || e.status !== "allow").slice(0, limit);
    const filter = includeAllowedDecisions ? "" : " WHERE NOT (event='policy_decision' AND status='allow')";
    return this.db.prepare("SELECT time,event,provider,tool,duration_ms AS durationMs,ok,mutated,dry_run AS dryRun,calls,count,status,execution_id AS executionId,kind,action,policy_rule AS policyRule FROM audit_events" + filter + " ORDER BY id DESC LIMIT ?").all(limit) as unknown as AuditEvent[];
  }
  stats() {
    const cutoff = new Date(Date.now() - 86400000).toISOString();
    let rows: { hour: string; provider: string; calls: number; failures: number }[];
    if (this.db && !this.failed) {
      rows = this.db.prepare("SELECT substr(time,1,13) AS hour, provider, count(*) AS calls, sum(CASE WHEN ok=0 THEN 1 ELSE 0 END) AS failures FROM audit_events WHERE event='upstream_call' AND time >= ? GROUP BY hour,provider").all(cutoff) as unknown as typeof rows;
    } else {
      rows = this.memory.filter(e => e.event === "upstream_call" && e.time >= cutoff)
        .map(e => ({ hour: e.time.slice(0, 13), provider: e.provider, calls: 1, failures: e.ok === 0 ? 1 : 0 }));
    }
    return { calls: rows.reduce((n, r) => n + r.calls, 0), failures: rows.reduce((n, r) => n + r.failures, 0), hours: rows };
  }
  close() { this.insert = undefined; this.db?.close(); this.db = undefined; }
}
