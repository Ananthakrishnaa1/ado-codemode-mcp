import test from "node:test";
import assert from "node:assert/strict";
import { Script, runInNewContext } from "node:vm";
import { html, app } from "../src/dashboard-assets.ts";
import { AuditStore } from "../src/audit.ts";
import { config } from "../src/config.ts";

test("dashboard has a collapsed directory and valid browser script", () => {
  assert.match(html, /<details id="directory-details">/);
  assert.match(html, /id="more-tools"/);
  assert.match(html, /id="more-events"/);
  assert.doesNotThrow(() => new Script(app));
});

test("activity descriptions use plain language and distinguish failures", () => {
  const section = app.slice(app.indexOf("function toolSubject"), app.indexOf("function relativeTime"));
  const describe = runInNewContext(section + "; eventText", {
    label: (p: string) => p === "ado" ? "Azure DevOps" : "GitHub",
  }) as (e: Record<string, unknown>) => { title: string; description: string };
  assert.equal(describe({ event: "upstream_call", tool: "search_code", provider: "ado", ok: 1 }).title, "Searched code files");
  assert.equal(describe({ event: "upstream_call", tool: "wit_work_item", action: "get", kind: "read", provider: "ado", ok: 0 }).title, "Could not read work items");
  assert.equal(describe({ event: "connection_status", provider: "ado", status: "degraded" }).description, "Needs attention");
});

test("audit stores only known actions for activity display", async () => {
  const store = new AuditStore({ ...config(), sqliteEnabled: true, sqlitePath: ":memory:" });
  try {
    await store.open();
    store.record({ event: "upstream_call", name: "wit_work_item", kind: "read", action: "get", ok: true });
    store.record({ event: "upstream_call", name: "wit_work_item", kind: "write", action: "private-value", ok: false });
    const [unknown, known] = store.recent();
    assert.equal(unknown.action, null);
    assert.equal(known.action, "get");
    assert.equal(known.kind, "read");
  } finally { store.close(); }
});
