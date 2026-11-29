// Copies Prod tabs (simmer:tab:*) into Dev (<target>:tab:*), skipping Checkout and Checkout passkeys.
// Usage:
//   vercel env pull /tmp/simmer-preview.env --environment=preview
//   node scripts/clone-to-dev.mjs /tmp/simmer-preview.env
// The env file is deleted immediately after reading (via ops-env.mjs).
import { fromEnvFile } from "./ops-env.mjs";

const SKIP = new Set(["Checkout", "Checkout passkeys"]);
const { redis, ns: target } = fromEnvFile(process.argv[2]);
const source = "simmer";

if (!target || target === source || target.includes("SENSITIVE")) {
  console.error(`Refusing to clone: pass SIMMER_DATA_PREFIX=<dev-prefix> (got "${target || "empty"}").`);
  process.exit(2);
}

const keys = ((await redis("KEYS", `${source}:tab:*`)) ?? []).sort();
let copied = 0;
for (const k of keys) {
  const tab = k.slice(`${source}:tab:`.length);
  if (SKIP.has(tab)) continue;
  const val = await redis("GET", k);
  if (val == null) continue;
  await redis("SET", `${target}:tab:${tab}`, val);
  await redis("INCR", `${target}:tabv:${tab}`);
  copied++;
}
console.log(`Cloned ${copied} tabs from "${source}" → "${target}" (skipped Checkout & Checkout passkeys).`);
