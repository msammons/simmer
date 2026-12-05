// Shared by ops scripts: reads a pulled env file (vercel env pull <file> --environment=production), deletes it at
// once, and talks to the Redis database through its REST address. Never prints a secret.
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../", import.meta.url)));

/** The Redis address, token and key prefix from the env file, which is deleted as soon as it's read. */
export function fromEnvFile(filePath, { readOnly = false } = {}) {
  if (!filePath) throw new Error("Give the path of a pulled env file (vercel env pull <file> --environment=production).");
  const resolved = path.resolve(filePath);
  if (resolved === REPO_ROOT || resolved.startsWith(REPO_ROOT + path.sep)) {
    throw new Error(`Refusing to read or delete ${resolved} inside the repository; pull the env file to /tmp instead.`);
  }
  let text;
  try { text = readFileSync(resolved, "utf8"); } finally { try { rmSync(resolved, { force: true }); } catch { /* already gone */ } }
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = readOnly
    ? (env.KV_REST_API_READ_ONLY_TOKEN || env.UPSTASH_REDIS_REST_READ_ONLY_TOKEN || env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN)
    : (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN);
  if (!url || !token) throw new Error("That env file has no Redis address and token.");
  // Dev's prefix is a hidden value in Vercel, so a pulled preview file carries the name with nothing after it (Dec 1:
  // a Dev read fell back to "simmer" and printed the household's helper as Dev's). Named but empty: refuse.
  if (!process.env.SIMMER_DATA_PREFIX && "SIMMER_DATA_PREFIX" in env && !env.SIMMER_DATA_PREFIX) {
    throw new Error("This env file names SIMMER_DATA_PREFIX but it came through empty (Vercel hides its value). Run again with SIMMER_DATA_PREFIX=<dev-prefix> in front.");
  }
  const ns = process.env.SIMMER_DATA_PREFIX || env.SIMMER_DATA_PREFIX || "simmer";
  /** One Redis command, e.g. redis("LRANGE", key, 0, -1). */
  const redis = async (...cmd) => {
    const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(cmd.map(String)) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || body.error) throw new Error(`Redis said ${r.status}${body.error ? ": " + body.error : ""}`);
    return body.result;
  };
  return { redis, ns };
}
