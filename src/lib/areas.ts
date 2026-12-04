// Store areas on Shop (Marcela, Dec 3: "like AnyList": within each store, things grouped by the part of that store
// they're in; not aisles). Each store has its own fixed list, in the order she walks it (Matt-approved drafts, Dec 3).
// The List tab's four sections (groceries.ts) are separate and unchanged: an area is only for Shop. Where a thing is
// remembered by its name in the Ingredients tab, one area per store (groceries.ts), guessed with its store and section,
// and moved by her from a row's ⋯. Shared by the phone and the server; plain code, with tests.
import type { Section, Store } from "./groceries";

export const OTHER = "Other";
export const AREAS: Record<Store, readonly string[]> = {
  safeway: ["Produce", "Bakery", "Deli", "Meat & seafood", "Dairy & eggs", "Pantry", "Snacks & drinks", "Frozen", "Household", OTHER],
  "trader-joes": ["Produce", "Bread", "Dairy & cheese", "Meat", "Pantry", "Snacks", "Frozen", OTHER],
  costco: ["Produce", "Meat", "Bakery", "Dairy", "Pantry", "Frozen", "Household", OTHER],
};

/** A thing's remembered area in each store (any may be missing until it's guessed or moved). */
export type Areas = Partial<Record<Store, string>>;

/** The store's area a cell or a guess names, in the store's own spelling ("meat & seafood" → "Meat & seafood"), or undefined. */
export function asArea(store: Store, s: unknown): string | undefined {
  if (typeof s !== "string") return undefined;
  const k = s.trim().toLowerCase();
  return k ? AREAS[store].find((a) => a.toLowerCase() === k) : undefined;
}

/** Whether every store's area is known (otherwise it's still to guess). */
export const allAreas = (a: Areas | undefined) => Boolean(a) && (Object.keys(AREAS) as Store[]).every((s) => asArea(s, a![s]));

/** Until it's guessed, an area from the List's section where one fits: Pantry, Frozen, Household; fresh is too broad. */
const FROM_SECTION: Record<Section, string> = { fresh: OTHER, pantry: "Pantry", freezer: "Frozen", household: "Household" };

/** Where a thing shows on Shop at a store: as remembered, else from its section while it's being guessed, else Other. */
export function areaOf(store: Store, section: Section, remembered?: Areas): string {
  return asArea(store, remembered?.[store]) ?? asArea(store, FROM_SECTION[section]) ?? OTHER;
}

/** Rows under their store's areas, in the store's order; an area with nothing isn't there. Rows keep their order inside. */
export function byArea<T>(store: Store, rows: T[], areaFor: (row: T) => string): { area: string; rows: T[] }[] {
  const by = new Map<string, T[]>();
  for (const r of rows) {
    const a = asArea(store, areaFor(r)) ?? OTHER;
    by.set(a, [...(by.get(a) ?? []), r]);
  }
  return AREAS[store].filter((a) => by.has(a)).map((area) => ({ area, rows: by.get(area)! }));
}

// ---- a product's size, off its name

/** The units Safeway's names end in ("- 16 Oz", "- 48 Fl. Oz.", "- 20 Count", "- 12-3.2 Oz"). */
const UNIT = String.raw`fl\.?\s*oz|fluid\s+ounces?|ounces?|oz|pounds?|lbs?|count|ct|gallons?|gal|quarts?|qt|pints?|pt|dozen|liters?|kg|g|ml|l|pk|pack|each|ea`;
const SIZE = new RegExp(String.raw`\s+-\s+(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*(${UNIT})\.?$`, "i");

/** A unit as it's shown: lower case, tidied ("Fl. Oz." → "fl oz", "Lbs" → "lb", "Ct" → "count"). */
function unitText(u: string): string {
  const k = u.toLowerCase().replace(/\.|\s+/g, "");
  const plain: Record<string, string> = { floz: "fl oz", fluidounce: "fl oz", fluidounces: "fl oz", ounce: "oz", ounces: "oz", lbs: "lb", pound: "lb", pounds: "lb", ct: "count", ea: "each", pk: "pack", gallons: "gallon", quarts: "quart", pints: "pint", liters: "liter" };
  return plain[k] ?? k;
}

/**
 * A Safeway name with its size taken off the end, to show it on the small line instead (Matt, Dec 3: 22 of her 25 saved
 * names end in " - 16 Oz"): "Philadelphia Original Cream Cheese Spread - 16 Oz" → { name: "Philadelphia Original Cream
 * Cheese Spread", size: "16 oz" }; "- 16-2 Oz" (16 of 2 oz) → "16 × 2 oz". A name without that ending stays whole, size "".
 */
export function splitSize(full: string): { name: string; size: string } {
  const m = full.match(SIZE);
  const name = m ? full.slice(0, m.index).trim() : "";
  if (!m || !name) return { name: full, size: "" };
  return { name, size: `${m[1]}${m[2] ? ` × ${m[2]}` : ""} ${unitText(m[3])}` };
}
