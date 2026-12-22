// Launch the same proxy with the optional local dashboard enabled.
process.env.DASHBOARD_ENABLED = "true";
process.env.MCP_TRANSPORT = "http";
await import("./index.ts");
