import test from "node:test";
import assert from "node:assert/strict";
import { Adapter } from "../src/adapter.ts";
import { AuditStore } from "../src/audit.ts";
import { config } from "../src/config.ts";
import { FixtureUpstream } from "../src/fixture.ts";
import { ToolGovernance } from "../src/governance.ts";
import { setLogSink } from "../src/security.ts";

test("SDK policy denies by default and deny overrides allow", () => {
  const policy = new ToolGovernance("policies/default.json");
  const context = { kind: "write" as const, provider: "ado" as const,
    tool: "wit_work_item_write", operation: "task-description-update" as const,
    action: "update", dryRun: false, writeEnabled: true };
  assert.equal(policy.evaluate(context).allowed, true);
  assert.deepEqual(policy.evaluate({ ...context, action: "delete" }), { allowed: false, rule: "deny-deletes" });
  assert.equal(policy.evaluate({ ...context, tool: "wiki" }).allowed, false);
  assert.equal(policy.evaluate({ ...context, operation: "tool-call" }).allowed, false);
  assert.equal(policy.evaluate({ ...context, writeEnabled: false }).allowed, false);
  assert.deepEqual(policy.evaluate({ ...context, provider: "github" }), { allowed: false, rule: "deny-github-writes" });
  assert.deepEqual(policy.evaluate({ ...context, kind: "read", action: "delete" }), { allowed: false, rule: "deny-deletes" });
  assert.throws(() => new ToolGovernance(".env.example"), /GOVERNANCE_POLICY_PATH/);
});

test("host restrictions remain in force and decisions are audited without arguments", async () => {
  const cfg = { ...config(), project: "Demo", governancePolicyPath: "policies/default.json",
    allowWrites: false, writeAllowlist: ["wit_work_item_write"], sqliteEnabled: true, sqlitePath: ":memory:" };
  const upstream = new FixtureUpstream();
  const adapter = new Adapter(upstream, await upstream.listTools(), cfg);
  const audit = new AuditStore(cfg);
  await audit.open();
  setLogSink(e => audit.record(e));
  try {
    const call = { op: "call", name: "wit_work_item_write",
      args: { action: "update", id: 42, updates: [], secret: "PRIVATE_VALUE" } };
    await assert.rejects(adapter.dispatch(call, false), /Write blocked/);
    assert.equal(adapter.calls, 0);
    const rawPreview = await adapter.dispatch(call, true) as any;
    assert.equal(rawPreview.preview, true);
    const preview = await adapter.dispatch({ op: "updateTask", args: { id: 42, context: "Repository context" } }, true) as any;
    assert.equal(preview.changed, true);
    assert.equal(adapter.mutated, false);
    const decisions = audit.recent().filter(e => e.event === "policy_decision");
    assert.ok(decisions.some(e => e.status === "deny"));
    assert.ok(decisions.some(e => e.status === "preview" && e.policyRule === "allow-work-item-update-preview"));
    assert.ok(decisions.some(e => e.status === "allow" && e.policyRule === "allow-classified-reads"));
    assert.doesNotMatch(JSON.stringify(decisions), /PRIVATE_VALUE/);
    cfg.allowWrites = true;
    await assert.rejects(adapter.dispatch({ ...call, args: { ...call.args, operation: "task-description-update" } }, false), /Write blocked/);
    await assert.rejects(adapter.dispatch({ ...call, args: { ...call.args, action: "delete" } }, false), /deny-deletes/);
    await assert.rejects(adapter.dispatch({ ...call, args: { ...call.args, action: "INVALID" } }, false), /invalid-action/);
    assert.equal(adapter.calls, 1); // Only the helper's work-item read reached upstream.
    const update = await adapter.dispatch({ op: "updateTask", args: { id: 42, context: "Repository context" } }, false) as any;
    assert.equal(update.mutated, true);
    assert.equal(adapter.mutated, true);
    assert.ok(audit.recent().some(e => e.event === "policy_decision" && e.policyRule === "allow-task-description-update"));
  } finally { setLogSink(); audit.close(); }
});
