// Ships a feature branch to Dev (Nov 23: the merge loop every round redid by hand), each step printed with its time:
//   node scripts/ship.mjs --title "What it does" --body /path/to/body.md
// 1. pushes the feature branch (never forced) and opens its pull request into dev if it has none (the title and body
//    are needed then);
// 2. waits for GitHub's "check" to pass on the pushed commit: it waits for the check to appear (no checks reported
//    yet is never done), fails fast on repeated CLI/auth errors, and stops on a check failure;
// 3. merges into dev with a merge commit (no squash, no admin override, keeping the branch or letting PR rules handle),
//    then checks out dev and pulls it (fast-forward only; from a worktree, where dev is checked out elsewhere, it only fetches);
// 4. waits for Vercel's preview deployment of that commit to be Ready;
// 5. if the helper's version on origin/dev differs from extension-dev/'s (Dev's loaded copy), runs
//    `node scripts/release-helper.mjs dev` (only from the main folder: a worktree has no extension-dev/).
//
// Promotes Dev to Prod (Dec 2: done by hand the first time), from the main checkout (it has .vercel/ and extension/):
//   node scripts/ship.mjs --promote [--dry-run]
// 1. refuses unless origin/dev's checkout fingerprint is among Dev's passed test runs (simmer-test:checkout-dry-passed,
//    read through a pulled preview env file for the dev branch);
// 2. opens one pull request, dev into main, listing dev's own commits since main (--dry-run prints it and stops here);
// 3. waits for the "check", merges with a merge commit (dev is never deleted), waits for Vercel's production deployment
//    of the merge commit, moves dev up to it (fast-forward), releases the helper to extension/ if its version changed, and prints what's left to do by hand.
// A CI script, so it waits by asking again every few seconds, with a limit for each wait.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const began = Date.now();
const secs = (ms) => `${(ms / 1000).toFixed(0)} s`;
const run = (cmd, args, { quiet = false } = {}) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: quiet ? ["ignore", "pipe", "pipe"] : ["ignore", "pipe", "inherit"] });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed${r.stderr ? `: ${r.stderr.trim()}` : ""}`);
  return r.stdout.trim();
};
const tryRun = (cmd, args) => { try { return run(cmd, args, { quiet: true }); } catch { return null; } };
const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const projectName = () => {
  const file = `${ROOT}.vercel/project.json`;
  const p = existsSync(file) ? parse(readFileSync(file, "utf8")) : null;
  return p?.projectName || p?.name || "simmer";
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function step(name, fn) {
  const t = Date.now();
  process.stdout.write(`▸ ${name}\n`);
  const said = await fn();
  console.log(`  ${said ? `${said} ` : ""}(${secs(Date.now() - t)}, ${secs(Date.now() - began)} in all)`);
}
/** Asks `look` every `every` ms until it answers something other than undefined, or gives up after `limit` ms. */
async function waitFor(what, look, { every = 10_000, limit = 30 * 60_000 } = {}) {
  const end = Date.now() + limit;
  let last = "";
  for (;;) {
    const r = await look((note) => { if (note !== last) { console.log(`  … ${note}`); last = note; } });
    if (r !== undefined) return r;
    if (Date.now() > end) throw new Error(`Gave up waiting for ${what} after ${secs(limit)}.`);
    await pause(every);
  }
}

/** Runs a CLI poll command, failing fast after 3 consecutive errors so auth/CLI failures don't spin for 15-30 min. */
function pollCli(cmd, args, state) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (r.status !== 0) {
    state.errors++;
    const msg = r.stderr?.trim() || `exit ${r.status}`;
    if (state.errors >= 3) throw new Error(`${cmd} failed ${state.errors} times: ${msg}`);
    return null;
  }
  state.errors = 0;
  return r.stdout.trim();
}

/** Waits for the newest "check" run on this exact commit to pass; none reported yet is never done. */
const waitForCheck = (sha) => {
  const state = { errors: 0 };
  return waitFor("the check", (note) => {
    const raw = pollCli("gh", ["api", `repos/{owner}/{repo}/commits/${sha}/check-runs?check_name=check`], state);
    if (raw === null) { note("retrying GitHub check lookup"); return undefined; }
    const runs = JSON.parse(raw).check_runs ?? [];
    const latest = runs.sort((a, b) => Date.parse(b.started_at ?? 0) - Date.parse(a.started_at ?? 0))[0];
    if (!latest) { note("no check reported yet"); return undefined; }
    if (latest.status !== "completed") { note(`check ${latest.status.replace("_", " ")}`); return undefined; }
    if (latest.conclusion === "success") return `passed: ${latest.html_url}`;
    throw new Error(`The check ended ${latest.conclusion}: ${latest.html_url}`);
  });
};

/** Waits for Vercel's deployment of this commit in `env` ("production" or "preview") to be Ready. */
const waitForDeployment = (sha, env = "production") => {
  const state = { errors: 0 };
  const proj = projectName();
  return waitFor(`Vercel (${env})`, (note) => {
    const raw = pollCli("vercel", ["ls", proj, "--environment", env, "--json"], state);
    if (raw === null) { note("retrying Vercel deployment lookup"); return undefined; }
    const all = JSON.parse(raw).deployments ?? [];
    const mine = all.filter((d) => d.meta?.githubCommitSha === sha).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!mine) { note(`no ${env} deployment of ${sha.slice(0, 7)} yet`); return undefined; }
    if (mine.state === "READY") return `Ready: ${mine.url}`;
    if (mine.state === "ERROR" || mine.state === "CANCELED") throw new Error(`The deployment ended ${mine.state}: ${mine.url}`);
    note(mine.state.toLowerCase());
    return undefined;
  }, { every: 5_000, limit: 15 * 60_000 });
};

/** The helper version on `origin/<branch>` and in `<folder>/manifest.json`. */
function helperVersions(branch = "main", folder = "extension") {
  const target = parse(tryRun("git", ["show", `origin/${branch}:extension-src/manifest.json`]))?.version ?? "";
  let loaded = "";
  try { loaded = JSON.parse(readFileSync(`${ROOT}${folder}/manifest.json`, "utf8")).version; } catch { /* none yet */ }
  return { target, loaded };
}
/** Releases the helper to `<folder>/` when `origin/<branch>`'s version differs from the loaded one; says what it did. */
function releaseHelper(which = "prod") {
  const dev = which === "dev";
  const [branch, folder] = dev ? ["dev", "extension-dev"] : ["main", "extension"];
  const { target, loaded } = helperVersions(branch, folder);
  if (target === loaded) return { released: false, said: `unchanged (${loaded})` };
  execFileSync("node", ["scripts/release-helper.mjs", ...(dev ? ["dev"] : [])], { cwd: ROOT, stdio: "inherit" });
  return { released: true, said: `released ${target} (was ${loaded || "none"})` };
}
const printAt = (ref) => parse(tryRun("git", ["show", `${ref}:src/lib/checkout-print.json`]))?.print ?? null;

/** Simmer Dev's data prefix: its passed test runs are read only from here, never from the household's. */
const DEV_PREFIX = "simmer-test";
/** Dev's passed test-run fingerprints, read through a preview env file pulled for the dev branch (deleted as read). */
async function devPassedRuns() {
  const dir = mkdtempSync(path.join(tmpdir(), "simmer-promote-"));
  try {
    const file = path.join(dir, "dev.env");
    run("vercel", ["env", "pull", file, "--environment=preview", "--git-branch=dev", "--yes"], { quiet: true });
    process.env.SIMMER_DATA_PREFIX = DEV_PREFIX; // Vercel hides Dev's prefix, so the pulled file has it empty.
    const { fromEnvFile } = await import("./ops-env.mjs");
    const { redis, ns } = fromEnvFile(file, { readOnly: true });
    if (ns !== DEV_PREFIX) throw new Error(`Read ${ns}'s data, not Dev's (${DEV_PREFIX}); stopping.`);
    return parse(await redis("GET", `${ns}:checkout-dry-passed`)) ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function promote({ dryRun }) {
  if (!existsSync(`${ROOT}.vercel/project.json`) || !existsSync(`${ROOT}extension/manifest.json`)) {
    throw new Error("Run --promote from the main Simmer checkout: it needs .vercel/ (linked to Vercel) and extension/ (Prod's helper).");
  }
  if (tryRun("gh", ["api", "repos/{owner}/{repo}", "--jq", ".delete_branch_on_merge"]) !== "false") {
    throw new Error("GitHub is set to delete branches when merged (or couldn't say), which would delete dev; turn that off first.");
  }
  let sha, print, mainPrint, commits;
  await step("Fetch", () => {
    run("git", ["fetch", "-q", "origin"], { quiet: true });
    sha = run("git", ["rev-parse", "origin/dev"]);
    print = printAt(sha);
    mainPrint = printAt("origin/main");
    commits = run("git", ["log", "--no-merges", "--reverse", "--format=- %s (%h)", "origin/main..origin/dev"]);
    if (!print) throw new Error(`origin/dev (${sha.slice(0, 7)}) has no checkout fingerprint in src/lib/checkout-print.json.`);
    return `dev is at ${sha.slice(0, 7)}, fingerprint ${print}${print === mainPrint ? " (same as Prod's)" : ` (Prod's is ${mainPrint ?? "none"})`}`;
  });
  if (!commits) { console.log("Nothing to promote: dev has no commits of its own since main."); return; }

  await step("Dev test run", async () => {
    const passed = await devPassedRuns();
    if (!passed.includes(print)) {
      throw new Error(`Dev has no passed test run for this fingerprint (${print}). Do a test run in Simmer Dev first (docs/CHECKOUT.md), then promote again.`);
    }
    return `passed for ${print}`;
  });

  const title = `Promote Dev to Prod (${new Date().toISOString().slice(0, 10)})`;
  const body = `Dev's commits since main:\n\n${commits}\n\nDev's test run passed for checkout fingerprint ${print}.\n`;
  if (dryRun) {
    // After the merge main's helper is dev's, so compare dev's version with the loaded one.
    const { loaded } = helperVersions();
    const dev = parse(tryRun("git", ["show", "origin/dev:extension-src/manifest.json"]))?.version ?? "";
    console.log(`\nWould open "${title}" (dev into main) with:\n\n${body}`);
    console.log(`The helper would be ${dev === loaded ? `unchanged (${loaded})` : `released after the merge: ${loaded || "none"} → ${dev}`}.`);
    console.log("Dry run: stopped before opening the pull request.");
    return;
  }

  let pr;
  await step("Pull request", () => {
    const open = parse(tryRun("gh", ["pr", "list", "--head", "dev", "--base", "main", "--state", "open", "--json", "number,url,headRefOid"]))?.[0];
    if (open) {
      if (open.headRefOid !== sha) throw new Error(`#${open.number} is open but its dev (${open.headRefOid.slice(0, 7)}) isn't the one checked (${sha.slice(0, 7)}); run again.`);
      pr = open; return `#${pr.number} already open: ${pr.url}`;
    }
    const dir = mkdtempSync(path.join(tmpdir(), "simmer-promote-"));
    try {
      const file = path.join(dir, "body.md");
      writeFileSync(file, body);
      const url = run("gh", ["pr", "create", "--base", "main", "--head", "dev", "--title", title, "--body-file", file], { quiet: true }).split("\n").pop();
      pr = JSON.parse(run("gh", ["pr", "view", url, "--json", "number,url"], { quiet: true }));
    } finally { rmSync(dir, { recursive: true, force: true }); }
    return `#${pr.number} opened: ${pr.url}`;
  });

  await step(`Check on ${sha.slice(0, 7)}`, () => waitForCheck(sha));

  let merged;
  await step(`Merge #${pr.number}`, () => {
    // A merge commit of exactly the dev that was checked; no --delete-branch, so dev stays.
    run("gh", ["pr", "merge", String(pr.number), "--merge", "--match-head-commit", sha], { quiet: true });
    merged = run("gh", ["pr", "view", String(pr.number), "--json", "mergeCommit", "--jq", ".mergeCommit.oid"], { quiet: true });
    run("git", ["fetch", "-q", "origin"], { quiet: true });
    return `main is at ${merged.slice(0, 7)}`;
  });

  await step("Dev level with main", () => {
    // The merge commit has dev as a parent, so this is a fast-forward; a plain push, refused if dev moved meanwhile.
    const done = tryRun("git", ["push", "-q", "origin", `${merged}:refs/heads/dev`]);
    return done === null ? "dev moved meanwhile, so it wasn't moved up: merge main into dev by hand" : `dev is at ${merged.slice(0, 7)} too`;
  });

  await step("Vercel production", () => waitForDeployment(merged, "production"));

  let helper;
  await step("Helper", () => { helper = releaseHelper("prod"); return helper.said; });

  console.log(`Promoted in ${secs(Date.now() - began)}. Left for you, in the Prod Chrome profile:`);
  const todo = [];
  if (helper.released) todo.push("press reload on Simmer in chrome://extensions");
  todo.push("reload Simmer", "open Shop and check it looks right");
  if (print !== mainPrint) todo.push(`do a Prod test run before the next order (the checkout fingerprint changed: ${mainPrint ?? "none"} → ${print})`);
  todo.forEach((t, n) => console.log(`  ${n + 1}. ${t}`));
}

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const title = opt("--title"), bodyFile = opt("--body");

try {
  if (args.includes("--promote")) { await promote({ dryRun: args.includes("--dry-run") }); process.exit(0); }
  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === "main" || branch === "dev" || branch === "HEAD") throw new Error("Run this on a feature branch to ship to dev, not main or dev. Use --promote to promote dev to Prod.");
  if (run("git", ["status", "--porcelain", "--untracked-files=no"])) throw new Error("There are changes not committed; commit them first.");
  const sha = run("git", ["rev-parse", "HEAD"]);
  let pr;

  await step(`Push ${branch}`, () => { run("git", ["push", "-u", "origin", branch], { quiet: true }); return sha.slice(0, 7); });

  await step("Pull request", () => {
    const found = tryRun("gh", ["pr", "list", "--head", branch, "--base", "dev", "--state", "open", "--json", "number,url,state"]);
    const open = parse(found)?.[0];
    if (open && open.state === "OPEN") { pr = open; return `#${pr.number} already open: ${pr.url}`; }
    if (!title || !bodyFile) throw new Error("No open pull request for this branch: give --title and --body <file> to open one.");
    if (!existsSync(bodyFile)) throw new Error(`No body file at ${bodyFile}.`);
    const url = run("gh", ["pr", "create", "--base", "dev", "--head", branch, "--title", title, "--body-file", bodyFile], { quiet: true }).split("\n").pop();
    pr = JSON.parse(run("gh", ["pr", "view", url, "--json", "number,url,state"], { quiet: true }));
    return `#${pr.number} opened: ${pr.url}`;
  });

  await step(`Check on ${sha.slice(0, 7)}`, () => waitForCheck(sha));

  let merged;
  await step(`Merge #${pr.number}`, () => {
    // --match-head-commit: merges only the commit that was checked, never one pushed meanwhile.
    run("gh", ["pr", "merge", String(pr.number), "--merge", "--match-head-commit", sha], { quiet: true });
    merged = run("gh", ["pr", "view", String(pr.number), "--json", "mergeCommit", "--jq", ".mergeCommit.oid"], { quiet: true });
    // From a worktree, dev may be checked out in the main folder and can't be here too: then only fetch.
    if (tryRun("git", ["checkout", "-q", "dev"]) !== null) run("git", ["pull", "-q", "--ff-only"], { quiet: true });
    else run("git", ["fetch", "-q", "origin"], { quiet: true });
    return `dev is at ${merged.slice(0, 7)}`;
  });

  await step("Vercel preview (dev)", () => waitForDeployment(merged, "preview"));

  await step("Helper (Dev)", () => {
    // Chrome loads Dev's helper from the main folder's extension-dev/; a worktree has none and must not make one.
    if (!existsSync(`${ROOT}extension-dev`)) return "not released from here: this checkout has no extension-dev/ (run `node scripts/release-helper.mjs dev` in the main folder if the version changed)";
    run("git", ["fetch", "-q", "origin"], { quiet: true });
    const { released, said } = releaseHelper("dev");
    return released ? `${said}; press reload on Simmer Dev in Dev's chrome://extensions` : said;
  });
  console.log(`Shipped in ${secs(Date.now() - began)}.`);
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exit(1);
}
