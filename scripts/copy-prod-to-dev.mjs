// Gives Dev the household's real data at the start of each feedback round (Sam, Dec 4), so Dev shows her real List,
// Shop and Meals instead of a few made-up rows.
//   node scripts/copy-prod-to-dev.mjs           shows what it would copy and what it leaves alone; writes nothing
//   node scripts/copy-prod-to-dev.mjs --apply   backs up Dev's tabs it replaces, then copies
// It pulls the keys it needs from Vercel itself (Prod's and Dev's, into temporary files deleted as soon as they're read)
// and never prints a secret. Prod is read only with Prod's read-only Redis token, which can't write. Every write goes
// through one gate that refuses any key not under "simmer-test:", the destination written here and nowhere else.
// Only the household's own data is copied (COPY below). Dev keeps its own ordering settings, store and card, Face ID,
// Safeway sign-in, Simmer's copy of Dev's Safeway cart, the helper's registration, wake-ups and jobs, checkout state and
// test runs passed, passcode lockout counts, daily caps, error list, feedback and backups. A key not named in COPY is
// never copied, so anything added later stays Dev's own until someone decides.
// Dev's tabs it replaces are backed up first, in the app's backup shape (src/lib/ops/backup.ts); put them back with
//   vercel env pull <file> --environment=preview --git-branch=dev && SIMMER_DATA_PREFIX=simmer-test node scripts/restore.mjs <file> latest
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SOURCE = "simmer";
const DEST = "simmer-test"; // hard-coded: the household's data is never written
export const KEEP_BACKUPS = 7; // as the app keeps (src/lib/ops/backup.ts)
export const MAX_TAB_BYTES = 900_000; // as src/lib/ops/backup.ts: Upstash's free tier takes requests up to 1 MB

/** The household's own data: each tab's rows (and its version, counted up so open pages load the new rows). */
export const COPY = ["Bought", "Freezer", "Groups", "Ingredients", "List", "Lunch plan", "Lunches", "Made", "Plan", "Plan counts", "Planned", "Profile", "Recipes", "Safeway", "Staples", "Trips"];
/** Product details read from Safeway (src/lib/product-load.ts): the same products, copied with the time they have left. */
export const COPY_PREFIXES = ["product2:"];
/** Why each of Prod's other keys stays Dev's own. Anything not here or in COPY is left too, said as "not decided". */
export const KEEP_DEVS = {
  "tab:Checkout": "ordering on/off, limit, store and card",
  "tab:Checkout passkeys": "Face ID",
  "tab:Checkout record": "old checkout record tab",
  "tab:Safeway sign-in": "Safeway sign-in account",
  "tab:Pickup store": "Dev's pickup store",
  "tab:Safeway cart": "Simmer's copy of Dev's own Safeway cart",
  "tab:Safeway jobs": "old tab, unused",
  "tab:Safeway order": "old tab, unused",
  "checkout-dry-passed": "test runs passed",
  "checkout-record": "checkout record",
  "helper": "the helper's registration",
  "helper-away": "the helper's state",
  "helper-push": "the helper's wake-up subscription",
  "jobs": "helper jobs",
  "jobs-open": "helper jobs",
  "job:": "helper jobs",
  "job-times": "helper job timings",
  "claimed:": "helper jobs",
  "lock:": "passcode lockout counts",
  "lockout": "passcode lockout counts",
  "cap:": "daily limits",
  "errors": "error list",
  "feedback": "feedback",
  "backup:": "backups",
  "copied-from-sheet": "one-time Sheet move",
};

/** Why a Prod key (without its prefix) isn't copied, or "" when it is. */
export function skipWhy(rest) {
  if (rest.startsWith("tab:") && COPY.includes(rest.slice(4))) return "";
  if (rest.startsWith("tabv:")) return COPY.includes(rest.slice(5)) ? "" : "version of a tab Dev keeps";
  if (COPY_PREFIXES.some((p) => rest.startsWith(p))) return "";
  const hit = Object.keys(KEEP_DEVS).filter((k) => rest === k || (k.endsWith(":") && rest.startsWith(k)) || rest.startsWith(k + ":")).sort((a, b) => b.length - a.length)[0];
  return hit ? KEEP_DEVS[hit] : "not decided: stays Dev's";
}

/** A write to Redis, refused unless every key it names is Dev's. `keys`: the command's keys, as given. */
export function devOnly(keys) {
  const bad = keys.filter((k) => typeof k !== "string" || !k.startsWith(`${DEST}:`));
  if (bad.length || !keys.length) throw new Error(`Refusing a write outside ${DEST}: (${bad.length || "no"} keys).`);
}

/** The one EVAL that writes every tab (or takes it away, when Prod has none) and counts its version up. */
export const COPY_TABS = `local n = tonumber(ARGV[1])
for i = 1, n do
  if ARGV[1 + i] == "" then redis.call("DEL", KEYS[i]) else redis.call("SET", KEYS[i], ARGV[1 + i]) end
  redis.call("INCR", KEYS[n + i])
end
return n`;

/**
 * Splits COPY_TABS EVAL commands into batches under `maxBytes` so combined tab sizes never hit Upstash's 1 MB request cap.
 * Every key in every batch is validated with `devOnly`.
 */
export function copyTabCommands(copyList, prodTabs, maxBytes = 850_000) {
  const entries = copyList.map((t, i) => ({ tab: t, val: prodTabs[i] ?? "" }));
  if (!entries.length) return [];
  const encode = (batch) => {
    const keys = [...batch.map((e) => `${DEST}:tab:${e.tab}`), ...batch.map((e) => `${DEST}:tabv:${e.tab}`)];
    devOnly(keys);
    const cmd = ["EVAL", COPY_TABS, keys.length, ...keys, batch.length, ...batch.map((e) => e.val)];
    return { cmd, bytes: Buffer.byteLength(JSON.stringify(cmd.map(String))) };
  };
  const out = [];
  let batch = [];
  for (const e of entries) {
    if (batch.length && encode([...batch, e]).bytes > maxBytes) {
      out.push(encode(batch).cmd);
      batch = [e];
    } else {
      batch.push(e);
    }
  }
  if (batch.length) out.push(encode(batch).cmd);
  return out;
}

/** The checkout linked to the Vercel project: this one, or (in a worktree, which has no .vercel) the main one. */
function linked(root) {
  if (existsSync(path.join(root, ".vercel/project.json"))) return root;
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).stdout.trim();
  const main = path.dirname(common);
  if (existsSync(path.join(main, ".vercel/project.json"))) return main;
  throw new Error("No Vercel link here or in the main checkout: run `vercel link` in the simmer folder first.");
}

/** The variables of one Vercel environment, from a temporary file inside a private temp directory deleted as soon as read. */
function pull(cwd, args) {
  const dir = mkdtempSync(path.join(tmpdir(), "simmer-copy-"));
  const tmp = path.join(dir, "env");
  try {
    const r = spawnSync("vercel", ["env", "pull", tmp, ...args, "-y"], { cwd, stdio: ["ignore", "ignore", "inherit"] });
    if (r.status !== 0 || !existsSync(tmp)) throw new Error(`Couldn't pull keys from Vercel (${args.join(" ")}).`);
    const text = readFileSync(tmp, "utf8");
    return Object.fromEntries(text.split(/\r?\n/).map((l) => l.match(/^\s*([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/)).filter(Boolean).map(([, k, v]) => [k, v.replace(/^"(.*)"$/s, "$1")]));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const client = (url, token) => async (...cmd) => {
  const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(cmd.map(String)) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body.error) throw new Error(`Redis said ${r.status}${body.error ? ": " + body.error : ""}`);
  return body.result;
};

async function scan(redis, pattern) {
  const keys = [];
  let cur = "0";
  do { const [c, ks] = await redis("SCAN", cur, "MATCH", pattern, "COUNT", "500"); cur = String(c); keys.push(...ks); } while (cur !== "0");
  return [...new Set(keys)].sort();
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const bytes = (v) => (v == null ? 0 : Buffer.byteLength(v));

/** Reads, decides, and (only with apply) backs up and writes. `read`: Prod's read-only client; `write`: Dev's. */
export async function run(read, write, apply, now = new Date()) {
  const out = [];
  const prodKeys = await scan(read, `${SOURCE}:*`);
  const devKeys = await scan(read, `${DEST}:*`);
  // Room in the shared free database (five apps share it, never a paid plan): Simmer's part, which a copy at most doubles.
  const sizes = async (keys) => { let n = 0; for (const k of keys) n += Number(await read("MEMORY", "USAGE", k).catch(() => 0)) || 0; return n; };
  const [prodSize, devSize, dbKeys] = [await sizes(prodKeys), await sizes(devKeys), await read("DBSIZE")];
  out.push(`Redis: ${dbKeys} keys in all; Prod (${SOURCE}) ${prodKeys.length} keys, ${kb(prodSize)}; Dev (${DEST}) ${devKeys.length} keys, ${kb(devSize)}.`);
  if (prodSize + devSize > 50 * 1024 * 1024) throw new Error("Simmer's data is over 50 MB: stop and check the free database's room before copying.");

  const tabs = COPY.map((t) => `${SOURCE}:tab:${t}`);
  const prodTabs = await read("MGET", ...tabs);
  const devTabs = await read("MGET", ...COPY.map((t) => `${DEST}:tab:${t}`));
  out.push("", "Copies (Prod → Dev):");
  COPY.forEach((t, i) => out.push(`  tab:${t}  ${prodTabs[i] == null ? "none in Prod: Dev's taken away" : kb(bytes(prodTabs[i]))}  (Dev now ${devTabs[i] == null ? "none" : kb(bytes(devTabs[i]))})`));
  const products = prodKeys.filter((k) => COPY_PREFIXES.some((p) => k.startsWith(`${SOURCE}:${p}`)));
  out.push(`  ${COPY_PREFIXES.join(", ")}*  ${products.length} keys`);

  const skipped = {};
  for (const k of prodKeys) {
    const why = skipWhy(k.slice(SOURCE.length + 1));
    if (!why) continue;
    const name = k.slice(SOURCE.length + 1).replace(/^(job:|backup:|cap:|claimed:|product2:).*/, "$1*");
    (skipped[why] ??= new Set()).add(name);
  }
  out.push("", "Left as Dev's own:");
  for (const [why, names] of Object.entries(skipped).sort()) out.push(`  ${why}: ${[...names].join(", ")}`);

  if (!apply) return [...out, "", "Nothing written. Add --apply to back up Dev's tabs and copy."];

  // Back up Dev's tabs about to be replaced, in the app's shape (index written last, so a backup with one is whole).
  const prefix = `${DEST}:backup:`, key = `${prefix}${now.toISOString()}`;
  const held = COPY.map((t, i) => [t, devTabs[i]]).filter(([, v]) => v != null);
  const keptTabs = [], skippedTabs = [];
  for (const [t, v] of held) {
    const b = bytes(v);
    if (b > MAX_TAB_BYTES) { skippedTabs.push({ tab: t, bytes: b }); continue; }
    devOnly([`${key}:${t}`]);
    await write("SET", `${key}:${t}`, v);
    keptTabs.push(t);
  }
  devOnly([key]);
  await write("SET", key, JSON.stringify({ tabs: keptTabs, skipped: skippedTabs }));
  const all = await scan(read, `${prefix}*`);
  const times = [...new Set(all.map((k) => k.slice(prefix.length, prefix.length + 24)))].filter((t) => /^\d{4}-.*Z$/.test(t)).sort();
  const old = new Set(times.slice(0, Math.max(0, times.length - KEEP_BACKUPS)));
  const gone = all.filter((k) => old.has(k.slice(prefix.length, prefix.length + 24)));
  for (let i = 0; i < gone.length; i += 100) { devOnly(gone.slice(i, i + 100)); await write("DEL", ...gone.slice(i, i + 100)); }
  out.push("", `Backed up Dev's ${keptTabs.length} tabs as ${now.toISOString()}${skippedTabs.length ? ` (skipped ${skippedTabs.length} over ${MAX_TAB_BYTES} B)` : ""}.`);

  // Every tab and its version in batches under 1 MB, each batch updating rows + versions together.
  let n = 0;
  for (const cmd of copyTabCommands(COPY, prodTabs)) n += Number(await write(...cmd)) || 0;
  let p = 0;
  for (let i = 0; i < products.length; i += 50) {
    const batch = products.slice(i, i + 50);
    const vals = (await read("MGET", ...batch)) ?? [];
    for (let j = 0; j < batch.length; j++) {
      const k = batch[j], v = vals[j];
      if (v == null) continue;
      const ms = Number(await read("PTTL", k));
      if (ms === -2) continue;
      const to = `${DEST}:${k.slice(SOURCE.length + 1)}`;
      devOnly([to]);
      await (ms > 0 ? write("SET", to, v, "PX", ms) : write("SET", to, v));
      p++;
    }
  }
  const after = await sizes(await scan(read, `${DEST}:*`));
  return [...out, `Copied ${n} tabs and ${p} products. Dev (${DEST}) is now ${kb(after)}.`];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const apply = process.argv.includes("--apply");
    const root = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim() || process.cwd();
    const cwd = linked(root);
    const prod = pull(cwd, ["--environment=production"]);
    if (!prod.KV_REST_API_URL || !prod.KV_REST_API_READ_ONLY_TOKEN) throw new Error("Prod's keys came without the Redis address or its read-only token.");
    const read = client(prod.KV_REST_API_URL, prod.KV_REST_API_READ_ONLY_TOKEN);
    let write = async () => { throw new Error("No writes without --apply."); };
    if (apply) {
      const dev = pull(cwd, ["--environment=preview", "--git-branch=dev"]);
      if (!dev.KV_REST_API_URL || !dev.KV_REST_API_TOKEN) throw new Error("Dev's keys came without the Redis address and token.");
      if (dev.KV_REST_API_URL !== prod.KV_REST_API_URL) throw new Error("Dev and Prod use different databases; this script expects the shared one.");
      write = client(dev.KV_REST_API_URL, dev.KV_REST_API_TOKEN);
    }
    // The read-only token really can't write: checked before anything is read.
    const tryWrite = await read("SET", `${DEST}:copy-check`, "1").then(() => "wrote", (e) => String(e.message));
    if (tryWrite === "wrote") throw new Error("Prod's read-only token could write; stopping.");
    for (const line of await run(read, write, apply)) console.log(line);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
