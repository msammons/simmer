// A Safeway product's details (Marcela, Nov 29: "I would like to see the entire name of the product and ... click on
// the image and see it big so I can read the info. Like what flavor of yogurt"). Search and cart results only carry a
// product's id, name, price and one small picture; the rest is on Safeway's public product page, which the server reads
// (lib/product-load.ts, no sign-in needed) and this file turns into plain data. Pure, so the phone can use the picture
// helpers too.

/** One line of the nutrition label: `depth` 0 for a main line (Total Fat), 1 or 2 for the lines under it. */
export type NutritionLine = { name: string; amount: string; dv: string; depth: number };
export type Nutrition = { servings: string; serving: string; calories: string; lines: NutritionLine[] };
export type ProductDetails = {
  id: string;
  name: string;
  /** "18 Count", "32 Oz" */
  size: string;
  /** Safeway's price at its default store ("$10.99"), shown only when Simmer has no price of its own. */
  price: string;
  /** What it costs by the unit, when Safeway says ("$7.33 / dozen", "$0.31 / oz"). */
  unitPrice: string;
  /** Where Safeway shelves it ("Dairy, Eggs & Cheese › Eggs"). */
  aisle: string;
  /** Shoppers' stars out of 5 and how many rated it, or null. */
  rating: { stars: number; count: number } | null;
  /** Flavor, Type, Size… as Safeway names them ({ name: "Flavor", value: "Strawberry" }). */
  variants: { name: string; value: string }[];
  /** Organic, Vegetarian, Gluten Free… */
  tags: string[];
  /** Description, Ingredients, Product Details, Directions, Warnings… each with its text, in Safeway's order. */
  sections: { title: string; text: string }[];
  nutrition: Nutrition | null;
  /** Safeway's picture names for the product, front first ("960096423-C1N1"); see `pictureFor`. */
  pictures: string[];
};

const PICTURES = "https://images.albertsons-media.com/is/image/ABS/";

/** A product id as Safeway writes them (digits only), or "". */
export const productId = (s: unknown) => (typeof s === "string" && /^\d{4,15}$/.test(s) ? s : "");

/** A picture by Safeway's name for it, square, `px` wide (1200 is big enough to read a label's small print). */
export const pictureFor = (name: string, px: number) => `${PICTURES}${encodeURIComponent(name)}?wid=${px}&hei=${px}&fmt=jpg&qlt=85&defaultImage=Not_Available`;

/**
 * The same picture, big: Safeway's pictures come from one picture server that draws any size asked for, so a small
 * one's address (`…/ABS/960096423?$grid-product-card-desktop$`) becomes a 1200-wide one. Anything else is left as it is.
 */
export function bigPicture(src: string | undefined, px = 1200): string {
  if (!src) return "";
  const m = src.match(/^(?:https?:)?\/\/images\.albertsons-media\.com\/is\/image\/ABS\/([A-Za-z0-9_-]+)/);
  return m ? pictureFor(m[1], px) : src;
}

// ---- reading the page

/** Text as a person reads it: tags out, the common entities back, spaces tidied, each line kept. */
export function plain(s: unknown, max = 4000): string {
  if (typeof s !== "string" || s.startsWith("$")) return ""; // "$undefined" and the like are the page's own references
  return s
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|div)>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n")
    .slice(0, max);
}

/** The JSON value starting at `from` (an object or array), or null: strings are stepped over, so braces in them don't count. */
function valueAt(t: string, from: number): unknown {
  const open = t[from];
  if (open !== "{" && open !== "[") return null;
  let depth = 0, inString = false;
  for (let i = from; i < t.length; i++) {
    const c = t[i];
    if (inString) { if (c === "\\") i++; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") { if (--depth === 0) { try { return JSON.parse(t.slice(from, i + 1)); } catch { return null; } } }
  }
  return null;
}

/** The page's own data: its streamed parts (`self.__next_f.push([1,"…"])`), joined, since one value can span several. */
function streamed(html: string): string {
  let out = "";
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { out += JSON.parse(m[1]) as string; } catch { /* a part that doesn't read is left out */ }
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Safeway's data, read field by field with checks
type Any = any;
const arr = (v: unknown): Any[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 200) => (typeof v === "number" ? String(v) : plain(v, max));
const money = (v: unknown) => (typeof v === "number" && v > 0 ? `$${v.toFixed(2)}` : typeof v === "string" && /^\d+(\.\d+)?$/.test(v) && Number(v) > 0 ? `$${Number(v).toFixed(2)}` : "");

function nutritionOf(panels: unknown): Nutrition | null {
  const f: Any = arr(panels)[0]?.nutritionFacts;
  if (!f || typeof f !== "object") return null;
  const s: Any = f.servingDetails ?? {};
  const lines: NutritionLine[] = [];
  const walk = (list: unknown, depth: number) => {
    for (const n of arr(list)) {
      const name = str(n?.nutritionName, 60);
      if (!name || lines.length >= 40) continue;
      const q = str(n?.quantity, 20);
      lines.push({ name, amount: q ? `${q}${str(n?.uom, 10)}` : "", dv: str(n?.percentage, 10) ? `${str(n.percentage, 10)}%` : "", depth });
      if (depth < 2) walk(n?.subNutritient, depth + 1);
    }
  };
  walk(f.dailyValue, 0);
  walk(f.nutrient, 0);
  const serving = [str(s.servingSizeText, 30), str(s.servingSizeUOM, 30)].filter(Boolean).join(" ");
  const out = { servings: str(s.servingsPerContainer, 20), serving, calories: str(s.calories, 20), lines };
  return out.lines.length || out.calories || out.serving ? out : null;
}

/** Safeway's own heading for a part, or a plainer one ("productAttributes" is a code, not a heading). */
// The maker's address and phone are left out (Matt, Dec 1: "too much disclaimer text").
const HEADINGS: Record<string, string> = { productattributes: "", "product details": "Product details", "manufacturer/distributor": "" };
const heading = (h: string) => { const k = h.toLowerCase(); return k in HEADINGS ? HEADINGS[k] : /^[a-z]+[A-Z]/.test(h) ? "" : h; };

/** "$7.33 / dozen" from Safeway's price per unit and its unit ("DOZEN", "OZ", "LB", "EACH"); "" when either is missing. */
export function unitPriceOf(per: unknown, unit: unknown): string {
  const m = money(per), u = str(unit, 20).toLowerCase();
  return m && u ? `${m} / ${u === "each" || u === "ea" ? "each" : u}` : "";
}

function fromData(r: Any, id: string): ProductDetails | null {
  const doc: Any = arr(r?.catalog?.response?.docs).find((d: Any) => str(d?.pid ?? d?.id, 20) === id) ?? arr(r?.catalog?.response?.docs)[0];
  if (!doc || typeof doc !== "object") return null;
  const name = str(doc.name, 300);
  if (!name) return null;
  const detail: Any = doc.productDetail ?? {};
  const sections: { title: string; text: string }[] = [];
  const description = arr(detail.marketingContent).flatMap((m: Any) => [str(m?.marketCopy, 3000), ...arr(m?.featureBenefitBullets).map((b) => str(b, 300))]).filter(Boolean);
  if (description.length) sections.push({ title: "Description", text: description.join("\n") });
  for (const d of arr(detail.details)) {
    const title = heading(str(d?.header, 60)), text = str(d?.value, 4000);
    if (title && text && !sections.some((s) => s.title === title)) sections.push({ title, text });
  }
  const label: Any = arr(doc.labels)[0];
  const variants = arr(doc.variantDetails).slice(0, 12).map((v: Any) => ({ name: str(v?.variantName, 40), value: str(v?.variantValue, 120) })).filter((v) => v.name && v.value);
  const size = str(label?.accessibilityText, 60) || str(label?.labelName, 60) || variants.find((v) => /^size$/i.test(v.name))?.value || "";
  const rated: Any = arr(r?.reviewrating?.summary)[0];
  const stars = Number(rated?.avgRating), count = Number(rated?.reviewCount);
  const pictures = arr(r?.images?.items).map((p: Any) => str(p?.image, 60)).filter((p) => /^[A-Za-z0-9_-]+$/.test(p)).slice(0, 12);
  return {
    id, name, size, price: money(doc.price),
    unitPrice: unitPriceOf(doc.pricePer, doc.unitQuantity),
    aisle: [str(doc.departmentName, 60), str(doc.shelfName, 60)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" › "),
    rating: stars > 0 && stars <= 5 && count > 0 ? { stars: Math.round(stars * 10) / 10, count: Math.round(count) } : null,
    variants: variants.filter((v) => !(size && /^size$/i.test(v.name))), // the size is said once
    tags: [...new Set(arr(detail.healthClaimsAndAllergens).map((h: Any) => str(h?.name, 40)).filter(Boolean))].slice(0, 12),
    sections: sections.slice(0, 12),
    nutrition: nutritionOf(r?.nutritionPanels),
    pictures: pictures.length ? pictures : [id],
  };
}

/** The page's Product summary for search engines (name, picture, description, price): what's left when its data won't read. */
function fromSummary(html: string, id: string): ProductDetails | null {
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    const p = fromSummaryText(m[1], id);
    if (p) return p;
  }
  return null;
}

/** One summary for search engines, as its JSON text; null unless it's a Product with a name. */
function fromSummaryText(text: string, id: string): ProductDetails | null {
  let j: Any;
  try { j = JSON.parse(text); } catch { return null; }
  if (j?.["@type"] !== "Product") return null;
  const name = str(j.name, 300);
  if (!name) return null;
  const description = str(j.description, 3000);
  return {
    id, name, size: "", price: money(j.offers?.price), unitPrice: "", aisle: "", rating: null, variants: [], tags: [],
    sections: description && description !== name ? [{ title: "Description", text: description }] : [],
    nutrition: null, pictures: [id],
  };
}

/**
 * A product's details from what the helper read off its page (Dec 1: Safeway turns Simmer's server away, so the helper
 * fetches the page in the Safeway tab): the page's product data and its summary, each as JSON text. Null when neither reads.
 */
export function readProductParts(pdp: unknown, summary: unknown, id: string): ProductDetails | null {
  if (!productId(id)) return null;
  let data: unknown = null;
  if (typeof pdp === "string" && pdp) { try { data = JSON.parse(pdp); } catch { data = null; } }
  return (data ? fromData(data, id) : null) ?? (typeof summary === "string" && summary ? fromSummaryText(summary, id) : null);
}

/** A product page's details, or null when it isn't one (Safeway's "not found", a page that didn't come back whole). */
export function readProductPage(html: string, id: string): ProductDetails | null {
  if (!productId(id)) return null;
  const t = streamed(html);
  const at = t.indexOf('"initialPdpResponse":');
  const data = at >= 0 ? fromData(valueAt(t, at + '"initialPdpResponse":'.length), id) : null;
  return data ?? fromSummary(html, id);
}
