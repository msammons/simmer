import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  ".data",
  ".claude",
  ".gemini",
  "extension",
  "extension-dev",
  "safeway",
]);

const SKIP_FILES = new Set(["package-lock.json"]);

const TEXT_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".css",
  ".html",
  ".yml",
  ".yaml",
  ".csv",
  ".svg",
  ".txt",
]);

/** 12-char SHA-256 hex prefixes of forbidden household names/city (stand-ins only per docs/WORKING.md). */
const FORBIDDEN_HASHES = new Set([
  "4f31fa50e5bd",
  "bd4f36576236",
  "960f98428570",
  "b18aaa6c6b92",
  "d59882d02236",
]);

/** Temporary allowlist: checkout-fingerprinted files scrubbed in PR 4/5 so this PR keeps checkout-print.json untouched. */
const FINGERPRINTED_ALLOWLIST = new Set([
  "extension-src/google.js",
  "extension-src/page.js",
  "extension-src/safeway.js",
  "src/lib/safeway-helper.mjs",
]);

const FORBIDDEN_AI_LINES = [
  `Generated with ${"[Claude Code]"}`,
  `Co-Authored-By: ${"Claude"}`,
  `Co-Authored-By: ${"Gemini"}`,
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || SKIP_FILES.has(name)) continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (st.isFile() && (TEXT_EXTS.has(path.extname(name)) || name.startsWith("."))) out.push(full);
  }
  return out;
}

const wordHash = (w: string) => createHash("sha256").update(w).digest("hex").slice(0, 12);

describe("public repo hygiene (docs/WORKING.md)", () => {
  const files = walk(ROOT);

  it("keeps real household names and city out of tracked text files (stand-ins only)", () => {
    const hits: string[] = [];
    for (const full of files) {
      const rel = path.relative(ROOT, full).replace(/\\/g, "/");
      if (FINGERPRINTED_ALLOWLIST.has(rel)) continue;
      const text = readFileSync(full, "utf8");
      const seen = new Set<string>();
      for (const m of text.matchAll(/[a-zA-Z]+/g)) {
        const w = m[0].toLowerCase();
        if (!seen.has(w) && FORBIDDEN_HASHES.has(wordHash(w))) {
          seen.add(w);
          hits.push(rel);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("keeps AI attribution footers out of source and scripts", () => {
    const hits: string[] = [];
    for (const full of files) {
      const rel = path.relative(ROOT, full).replace(/\\/g, "/");
      const text = readFileSync(full, "utf8").toLowerCase();
      if (FORBIDDEN_AI_LINES.some((s) => text.includes(s.toLowerCase()))) hits.push(rel);
    }
    expect(hits).toEqual([]);
  });
});
