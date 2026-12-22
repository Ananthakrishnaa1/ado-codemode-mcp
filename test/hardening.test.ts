import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { config } from "../src/config.ts";
import { upstreamEnvironment } from "../src/upstream-env.ts";

test("upstreams receive only platform and explicitly selected variables", () => {
  const source = { PATH: "platform", HOME: "home", ADO_PAT: "ado-secret",
    GITHUB_MCP_TOKEN: "github-secret", MCP_BEARER_TOKEN: "gateway-secret",
    OPENAI_API_KEY: "other-secret", AZURE_CLIENT_SECRET: "azure-secret", CUSTOM_KEY: "custom" };
  assert.deepEqual(upstreamEnvironment(source, "ado", "pat", []), { PATH: "platform", HOME: "home" });
  assert.deepEqual(upstreamEnvironment(source, "github", "env", ["CUSTOM_KEY"]),
    { PATH: "platform", HOME: "home", CUSTOM_KEY: "custom" });
  assert.equal(upstreamEnvironment(source, "ado", "env", []).AZURE_CLIENT_SECRET, "azure-secret");
  for (const key of ["MCP_BEARER_TOKEN", "GITHUB_MCP_TOKEN", "NODE_OPTIONS", "LD_PRELOAD"])
    assert.throws(() => upstreamEnvironment(source, "ado", "pat", [key]), /Unsafe/);
  assert.throws(() => upstreamEnvironment(source, "github", "", ["ADO_PAT"]), /Unsafe/);
});

test("HTTP is token-free on loopback and rejects external binds", () => {
  const saved = { ...process.env };
  try {
    process.env.MCP_TRANSPORT = "http";
    process.env.MCP_HOST = "127.0.0.1";
    process.env.ADO_MODE = "fixture";
    process.env.GITHUB_MODE = "off";
    delete process.env.MCP_BEARER_TOKEN;
    assert.equal(config().transport, "http");
    process.env.MCP_HOST = "0.0.0.0";
    assert.throws(() => config(), /loopback/);
    process.env.MCP_HOST = "127.0.0.1";
    process.env.MCP_TRANSPORT = "stdio";
    delete process.env.MCP_BEARER_TOKEN;
    assert.doesNotThrow(() => config());
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("official ADO MCP executable is installed locally", () => {
  const require = createRequire(import.meta.url);
  assert.ok(existsSync(require.resolve("@azure-devops/mcp/dist/index.js")));
  assert.equal(require("@azure-devops/mcp/package.json").version, "2.11.1");
});
