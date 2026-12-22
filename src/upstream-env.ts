// Pass a small platform environment to upstreams. Credentials are added by
// the caller for the selected provider and authentication method only.
const platformKeys = [
  "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP",
  "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
  "PROGRAMFILES", "PROGRAMFILES(X86)", "LANG", "LC_ALL", "LC_CTYPE",
  "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME",
];
const azureEnvironmentKeys = [
  "AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET",
  "AZURE_CLIENT_CERTIFICATE_PATH", "AZURE_CLIENT_CERTIFICATE_PASSWORD",
  "AZURE_AUTHORITY_HOST", "AZURE_USERNAME", "AZURE_PASSWORD",
  "AZURE_FEDERATED_TOKEN_FILE", "AZURE_CONFIG_DIR", "AZURE_TOKEN_CREDENTIALS",
];
export function upstreamEnvironment(
  source: NodeJS.ProcessEnv, provider: "ado" | "github", auth: string, extraKeys: string[],
): NodeJS.ProcessEnv {
  const allowed = new Set(platformKeys);
  if (provider === "ado" && (auth === "env" || auth === "azcli")) {
    allowed.add("AZURE_CONFIG_DIR");
    if (auth === "env") for (const key of azureEnvironmentKeys) allowed.add(key);
  }
  for (const key of extraKeys) {
    const upper = key.toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(upper) ||
        /^(MCP_|NODE_OPTIONS$|NODE_PATH$|LD_|DYLD_|PYTHONPATH$|PYTHONHOME$|BASH_ENV$|ENV$)/.test(upper) ||
        (provider === "ado" ? /^GITHUB_/ : /^(ADO_|AZURE_|PERSONAL_ACCESS_TOKEN$)/).test(upper))
      throw new Error("Unsafe upstream environment variable name: " + key);
    allowed.add(upper);
  }
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source))
    if (value !== undefined && allowed.has(key.toUpperCase())) env[key] = value;
  return env;
}
