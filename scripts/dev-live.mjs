// npm run dev:live (Matt, Dec 4): the app on Matt's Mac at http://127.0.0.1:3918 against Dev's data (simmer-test), no
// passcode asked, so a change can be seen with real data, at phone size, before anyone says it's ready.
//   npm run dev:live              uses .env.live, pulling it first if it isn't there
//   npm run dev:live -- --pull    pulls it again (after a key changes in Vercel)
// .env.live is Dev's keys from Vercel (git-ignored by .env*), cut down to the Redis pair and Gemini: no passcode, no
// helper wake-up keys, no ordering switch, no Sheet or Safeway account. Never printed. The data prefix is set here, as
// Vercel hides Dev's: simmer-test, and the server refuses to start under this flag with any other (store/tabs.ts).
// Listens on 127.0.0.1 only, never the network. Under its flag the server asks no passcode and nothing reaches Safeway:
// no helper wake-ups or jobs, no ordering (lib/auth.ts). A Vercel build never skips the passcode (NODE_ENV production).
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PORT = "3918"; // Game Day's is 3917
const PREFIX = "simmer-test"; // Dev's data, never the household's "simmer"
const KEEP = ["KV_REST_API_URL", "KV_REST_API_TOKEN", "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_FALLBACK_MODEL"];

const root = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim() || process.cwd();
const file = path.join(root, ".env.live");

/** The checkout linked to the Vercel project: this one, or (in a worktree, which has no .vercel) the main one. */
function linked() {
  if (existsSync(path.join(root, ".vercel/project.json"))) return root;
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).stdout.trim();
  const main = path.dirname(common);
  if (existsSync(path.join(main, ".vercel/project.json"))) return main;
  console.error("No Vercel link here or in the main checkout: run `vercel link` in the simmer folder first.");
  process.exit(2);
}

const parse = (text) => Object.fromEntries(text.split(/\r?\n/).map((l) => l.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/)).filter(Boolean)
  .map(([, k, v]) => [k, /^".*"$/s.test(v) ? v.slice(1, -1).replace(/\\n/g, "\n") : v.replace(/^'(.*)'$/, "$1")]));

if (!existsSync(file) || process.argv.includes("--pull")) {
  const tmp = path.join(tmpdir(), `simmer-dev-${process.pid}.env`);
  try {
    const r = spawnSync("vercel", ["env", "pull", tmp, "--environment=preview", "--git-branch=dev", "-y"], { cwd: linked(), stdio: ["ignore", "ignore", "inherit"] });
    if (r.status !== 0 || !existsSync(tmp)) { console.error("Couldn't pull Dev's keys from Vercel."); process.exit(2); }
    const env = parse(readFileSync(tmp, "utf8"));
    const missing = ["KV_REST_API_URL", "KV_REST_API_TOKEN"].filter((k) => !env[k]);
    if (missing.length) { console.error(`Dev's keys came without ${missing.join(" and ")}.`); process.exit(2); }
    writeFileSync(file, KEEP.filter((k) => env[k]).map((k) => `${k}=${JSON.stringify(env[k])}`).join("\n") + "\n", { mode: 0o600 });
    chmodSync(file, 0o600);
    console.log("Pulled Dev's keys into .env.live.");
  } finally { rmSync(tmp, { force: true }); }
}

const keys = Object.fromEntries(Object.entries(parse(readFileSync(file, "utf8"))).filter(([k]) => KEEP.includes(k)));
const env = { ...process.env, ...keys, SIMMER_DATA_PREFIX: PREFIX, LOCAL_LIVE: "1", NEXT_PUBLIC_LOCAL_LIVE: "1" };
// Anything that reaches Safeway or the household stays out even if the shell has it.
for (const k of ["HOUSEHOLD_PASSCODE", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "CHECKOUT_ENABLED", "SAFEWAY_GOOGLE", "GOOGLE_SERVICE_ACCOUNT_JSON", "SHEET_ID", "VERCEL_ENV", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]) env[k] = "";

// Next stops on its very first start to show a notice about a newer version (Game Day, Dec 4): start it once more.
// Never run the upgrade it offers.
let stopping = false;
for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => { stopping = true; });
function start(again) {
  const began = Date.now();
  const child = spawn("npx", ["next", "dev", "-H", "127.0.0.1", "-p", PORT], { cwd: root, env, stdio: "inherit" });
  child.on("exit", (code) => {
    if (!again && !stopping && Date.now() - began < 20_000) { console.log("Next stopped at once; starting it again."); start(true); }
    else process.exit(code ?? 0);
  });
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
}
console.log(`Simmer on Dev's data: http://127.0.0.1:${PORT} (this Mac only; no passcode, nothing reaches Safeway).`);
start(false);
