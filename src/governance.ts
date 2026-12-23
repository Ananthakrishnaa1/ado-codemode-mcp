import { readFileSync } from "node:fs";
import { ConflictResolutionStrategy, PolicyEngine } from "@microsoft/agent-governance-sdk";
import { z } from "zod";
import type { Kind } from "./types.ts";

// Only host-derived attributes are passed to the SDK. Never pass tool arguments
// or credentials to policy evaluation or the audit log.
const contextSchema = z.strictObject({
  kind: z.enum(["read", "write"]).optional(),
  provider: z.enum(["ado", "github"]).optional(),
  tool: z.string().max(160).optional(),
  action: z.string().max(80).optional(),
  operation: z.enum(["tool-call", "task-description-update"]).optional(),
  dryRun: z.boolean().optional(),
  writeEnabled: z.boolean().optional(),
});
const policySchema = z.strictObject({
  name: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/),
  default_action: z.literal("deny"),
  rules: z.array(z.strictObject({
    name: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/),
    ruleAction: z.enum(["allow", "deny"]),
    condition: contextSchema,
  })).min(1).max(200),
}).refine(p => new Set(p.rules.map(r => r.name)).size === p.rules.length, "Duplicate rule names");

export interface ToolPolicyContext {
  kind: Kind;
  provider: "ado" | "github";
  tool: string;
  action: string | null;
  operation: "tool-call" | "task-description-update";
  dryRun: boolean;
  writeEnabled: boolean;
}
export interface ToolDecision {
  allowed: boolean;
  rule: string;
}

export class ToolGovernance {
  private readonly baseline = new PolicyEngine([], ConflictResolutionStrategy.DenyOverrides);
  private readonly additional?: PolicyEngine;

  constructor(policyPath = "") {
    this.baseline.loadPolicy({
      name: "proxy-baseline",
      default_action: "deny",
      rules: [
        { name: "read", ruleAction: "allow", condition: { kind: "read" } },
        { name: "write-preview", ruleAction: "allow", condition: { kind: "write", dryRun: true } },
        { name: "authorized-write", ruleAction: "allow", condition: { kind: "write", writeEnabled: true } },
      ],
    });
    if (policyPath) {
      try {
        const policy = policySchema.parse(JSON.parse(readFileSync(policyPath, "utf8")));
        this.additional = new PolicyEngine([], ConflictResolutionStrategy.DenyOverrides);
        this.additional.loadPolicy(policy);
      } catch {
        throw new Error("Invalid or unreadable GOVERNANCE_POLICY_PATH");
      }
    }
  }

  evaluate(context: ToolPolicyContext): ToolDecision {
    try {
      let rule = "default-deny";
      for (const engine of [this.baseline, this.additional]) {
        if (!engine) continue;
        const decision = engine.evaluatePolicy("local-proxy", { ...context, action: context.action ?? "" });
        // Only an explicit allow grants access. Errors and advisory actions fail closed.
        if (!decision.allowed || decision.action !== "allow")
          return { allowed: false, rule: decision.matchedRule || "default-deny" };
        rule = decision.matchedRule || "allow";
      }
      return { allowed: true, rule };
    } catch {
      return { allowed: false, rule: "evaluation-failed" };
    }
  }
}
