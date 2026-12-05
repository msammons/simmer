// Fills the folder Chrome loads the helper from with extension-src/ as released, never the files being edited:
//   node scripts/release-helper.mjs       extension/ from origin/main (Prod's Chrome profile loads it)
//   node scripts/release-helper.mjs dev   extension-dev/ from origin/dev (Simmer Dev's Chrome profile loads it)
// Prod is the one people use, so it keeps the plain name and shows as Simmer. The Dev copy's manifest is named
// Simmer Dev and gets the DEV icon, so the two profiles can't be mixed up in chrome://extensions; only that copy
// changes, never extension-src/, so the checkout fingerprint (a hash of extension-src/) stays the same.
// Git ignores both folders, so switching branches never touches them. Then press reload on Simmer in chrome://extensions
// in that profile.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, cpSync, readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const git = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 64 * 1024 * 1024 });
const gitDir = path.resolve(root, git("rev-parse", "--git-dir").toString("utf8").trim());
const commonDir = path.resolve(root, git("rev-parse", "--git-common-dir").toString("utf8").trim());
if (gitDir !== commonDir) {
  console.error("Run release-helper.mjs from the main Simmer checkout, not a linked worktree (Chrome loads extension/ and extension-dev/ from there).");
  process.exit(1);
}
const which = process.argv[2] ?? "prod";
if (which !== "prod" && which !== "dev") { console.error("Use: node scripts/release-helper.mjs [dev]"); process.exit(1); }
const dev = which === "dev";
const [branch, folder] = dev ? ["origin/dev", "extension-dev"] : ["origin/main", "extension"];
git("fetch", "-q", "origin");
const tmp = mkdtempSync(path.join(tmpdir(), "simmer-helper-"));
function prune(srcDir, outDir) {
  const keep = new Set(readdirSync(srcDir));
  for (const f of readdirSync(outDir)) {
    const outPath = path.join(outDir, f);
    if (!keep.has(f)) { rmSync(outPath, { recursive: true, force: true }); continue; }
    const srcPath = path.join(srcDir, f);
    if (statSync(outPath).isDirectory() && statSync(srcPath).isDirectory()) prune(srcPath, outPath);
  }
}
try {
  const tar = git("archive", branch, "extension-src");
  execFileSync("tar", ["-x", "-C", tmp], { input: tar });
  const src = path.join(tmp, "extension-src");
  if (dev) {
    const file = path.join(src, "manifest.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    manifest.name = "Simmer Dev";
    manifest.action = { ...manifest.action, default_title: "Simmer Dev" };
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(path.join(src, "icon.png"), git("show", `${branch}:public/icon-dev-192.png`));
  }
  const out = path.join(root, folder);
  // Write the new files over the old ones, then drop any the release no longer has, so the folder Chrome loads is
  // never empty (a job running in it keeps going) and stays the same folder (the profile keeps its setup).
  if (!existsSync(out)) mkdirSync(out);
  cpSync(src, out, { recursive: true, force: true });
  prune(src, out);
  const { name, version } = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
  console.log(`${folder}/ now holds the helper from ${branch}, ${version}, shown in Chrome as ${name}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
