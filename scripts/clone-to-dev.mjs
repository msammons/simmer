// Copies Prod tabs (simmer:tab:*) into Dev (<target>:tab:*), skipping Checkout, Checkout passkeys and Safeway sign-in
// (Dev signs in to Safeway with its own account, set in Dev's Settings; Matt, Dec 1). Then gives Dev the household's
// pickup store, and nothing else of Checkout, in Dev's "Pickup store" tab, so Dev's helper can switch Safeway to Pickup
// there (src/lib/pickup-store.ts).
// Usage:
//   vercel env pull /tmp/simmer-preview.env --environment=preview
//   node scripts/clone-to-dev.mjs /tmp/simmer-preview.env
// The env file is deleted immediately after reading (via ops-env.mjs).
import { fromEnvFile } from "./ops-env.mjs";

const SKIP = new Set(["Checkout", "Checkout passkeys", "Safeway sign-in", "Pickup store"]);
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
console.log(`Cloned ${copied} tabs from "${source}" → "${target}" (skipped ${[...SKIP].join(", ")}).`);

// The pickup store only: the Checkout row is on, limit, store, card; the rest stays in Prod.
let store = "";
try { store = String(JSON.parse((await redis("GET", `${source}:tab:Checkout`)) ?? "[]")?.[1]?.[2] ?? "").replace(/\s+/g, " ").trim().slice(0, 120); } catch { /* unreadable: none */ }
if (store) {
  await redis("SET", `${target}:tab:Pickup store`, JSON.stringify([["store"], [store]]));
  await redis("INCR", `${target}:tabv:Pickup store`);
  console.log("Gave Dev the household's pickup store.");
} else {
  await redis("DEL", `${target}:tab:Pickup store`);
  await redis("INCR", `${target}:tabv:Pickup store`);
  console.log("Prod has no pickup store; Dev has none either.");
}
