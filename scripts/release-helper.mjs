// Fills the folder Chrome loads the helper from with extension-src/ as released, never the files being edited:
//   node scripts/release-helper.mjs       extension-prod/ from origin/main (Prod's Chrome profile loads it)
//   node scripts/release-helper.mjs dev   extension-dev/ from origin/dev (Simmer Dev's Chrome profile loads it)
// Git ignores both folders, so switching branches never touches them. Then press reload on Simmer in chrome://extensions
// in that profile.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, cpSync, readFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const git = (...args) => execFileSync("git", args, { cwd: root });
const which = process.argv[2] ?? "prod";
if (which !== "prod" && which !== "dev") { console.error("Use: node scripts/release-helper.mjs [dev]"); process.exit(1); }
const [branch, folder] = which === "dev" ? ["origin/dev", "extension-dev"] : ["origin/main", "extension-prod"];
git("fetch", "-q", "origin");
const tmp = mkdtempSync(path.join(tmpdir(), "simmer-helper-"));
try {
  const tar = git("archive", branch, "extension-src");
  execFileSync("tar", ["-x", "-C", tmp], { input: tar });
  const out = path.join(root, folder);
  // Replace what's inside, keeping the folder itself, so Chrome's loaded copy stays the same folder.
  if (!existsSync(out)) mkdirSync(out);
  for (const f of readdirSync(out)) rmSync(path.join(out, f), { recursive: true, force: true });
  cpSync(path.join(tmp, "extension-src"), out, { recursive: true });
  const { version } = JSON.parse(readFileSync(path.join(out, "manifest.json"), "utf8"));
  console.log(`${folder}/ now holds the helper from ${branch}, ${version}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
