import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CSS_PATH = path.resolve(import.meta.dirname, "../app/globals.css");

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const m of block.matchAll(/(--[a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\b/g)) {
    vars[m[1]] = m[2].toUpperCase();
  }
  return vars;
}

function parsePalette(css: string) {
  const darkIdx = css.indexOf("@media (prefers-color-scheme: dark)");
  const beforeDark = darkIdx >= 0 ? css.slice(0, darkIdx) : css;
  const darkBlockMatch = darkIdx >= 0 ? css.slice(darkIdx).match(/\{([\s\S]*?\n)\}/) : null;
  const darkBlock = darkBlockMatch?.[1] ?? "";

  const extractMode = (section: string, defaults?: Record<string, string>) => {
    const rootMatch = section.match(/:root\s*\{([^}]*)\}/);
    const base = { ...defaults, ...parseVars(rootMatch?.[1] ?? "") };
    const themes: Record<string, Record<string, string>> = { simmer: base };
    for (const m of section.matchAll(/:root\[data-theme="([a-z-]+)"\]\s*\{([^}]*)\}/g)) {
      themes[m[1]] = { ...base, ...parseVars(m[2]) };
    }
    return { base, themes };
  };

  const light = extractMode(beforeDark);
  const dark = extractMode(darkBlock, light.base);
  return { light, dark };
}

describe("theme contrast ratios (WCAG AA >= 4.5:1)", () => {
  const css = readFileSync(CSS_PATH, "utf8");
  const { light, dark } = parsePalette(css);

  for (const [mode, palette] of [["light", light], ["dark", dark]] as const) {
    it(`${mode} mode core neutral, warn, and alert tokens meet 4.5:1`, () => {
      const b = palette.base;
      expect(contrast(b["--muted"], b["--bg"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(b["--muted"], b["--card"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(b["--muted"], b["--sunk"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(b["--alert"], b["--bg"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(b["--alert"], b["--card"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(b["--on-alert"], b["--alert"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(b["--warn-ink"], b["--warn-bg"])).toBeGreaterThanOrEqual(4.5);
    });

    for (const theme of ["simmer", "apricot", "blue", "indigo", "pink", "orange", "teal", "green"]) {
      it(`${mode} mode "${theme}" theme meets 4.5:1 on bg, card, and on-accent`, () => {
        const t = palette.themes[theme];
        expect(t).toBeDefined();
        expect(contrast(t["--accent"], t["--bg"])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t["--accent"], t["--card"])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t["--on-accent"], t["--accent"])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
