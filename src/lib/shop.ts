// The Shop tab's logic, kept out of the screens so it can be tested: which list items Find goes through and in what
// order, how search results are ordered (the usual first), what's in the cart for an item, and the cart's total.
import { prepare, score } from "./safeway-helper.mjs";
import type { Item, Staple } from "./groceries";
import type { CartLine, Pick } from "./safeway";
import { norm } from "./words";

export type Product = { id: string; name: string; price: string; image: string; inCart?: boolean; qty?: number };
/** One list item to find: what to search for first, how many, and its remembered product. */
export type FindItem = { id: string; item: string; quantity: string; usual: string; picked: { id: string; name: string; image?: string } | null; query: string; want: number };

/**
 * The picks left once a product Safeway is out of is removed (Matt, Dec 2: "it should automatically reset so i have to
 * find again"): every item that had that product, and the row's own item, lose their remembered product, so the row
 * shows Find and nothing puts the product back in the cart.
 */
export function withoutPicks<P extends { item: string; id: string }>(picks: P[], productId: string, item = ""): P[] {
  const k = item ? norm(item) : "";
  return picks.filter((p) => p.id !== productId && !(k && norm(p.item) === k));
}

/** The Safeway items Find goes through, in the list's order: unchecked, leaving out the "check you have these" ones. */
export function findItems(items: Item[], staples: Staple[], picks: Pick[]): FindItem[] {
  return prepare({ items, staples }, picks) as FindItem[];
}

/**
 * Which list item a product added from Find is for: the item showing, unless the words searched were typed in for
 * something else (the product shares no word with the item or its usual product and isn't its remembered one). Then
 * it goes in the cart for no item, and doesn't become the item's usual.
 */
export function addedFor<I extends { id: string; item: string; usual: string; query: string; picked: { id: string } | null }>(p: { id: string; name: string }, it: I, query: string): I | null {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (same(query, it.query) || it.picked?.id === p.id) return it;
  return score(p.name, it.item) > 0 || (it.usual && score(p.name, it.usual) > 0) ? it : null;
}

/** What's in the cart for a list item (by the item it was added for). */
export const cartFor = (cart: CartLine[], itemId: string) => cart.filter((l) => l.itemId === itemId);
export const qtyFor = (cart: CartLine[], itemId: string) => cartFor(cart, itemId).reduce((n, l) => n + l.qty, 0);

/** The next item after `from` with nothing in the cart yet, or -1 when every one after it has something. */
function nextToFind(items: FindItem[], cart: CartLine[], from: number): number {
  for (let i = from + 1; i < items.length; i++) if (!qtyFor(cart, items[i].id)) return i;
  return -1;
}

/**
 * Search results in the order to show them: the remembered product first, marked as the usual; without one, a result
 * that clearly matches the house's usual product is marked instead. The rest by how well they match, Safeway's own
 * order breaking ties (so a sponsored result that matches no better doesn't jump ahead).
 */
export function rankResults<P extends Product>(products: P[], wanted: { picked?: { id: string } | null; usual?: string; item: string; query?: string }): { product: P; usual: boolean }[] {
  // Her own search words, when she typed other ones (Nov 18: "Fresh parmesan" still put grated first, as the list said).
  const typed = wanted.query?.trim() && norm(wanted.query) !== norm(wanted.item) ? wanted.query.trim() : "";
  const target = typed || wanted.usual || wanted.item;
  const ranked = products.map((p, i) => ({ p, i, s: score(p.name, target) })).sort((a, b) => b.s - a.s || a.i - b.i).map((r) => r.p);
  let usualId = wanted.picked && products.some((p) => p.id === wanted.picked!.id) ? wanted.picked.id : "";
  if (!usualId && wanted.usual && ranked.length) {
    const s0 = score(ranked[0].name, wanted.usual), s1 = ranked[1] ? score(ranked[1].name, wanted.usual) : 0;
    if (s0 >= 0.8 && s0 - s1 >= 0.2 - 1e-9) usualId = ranked[0].id;
  }
  const first = ranked.filter((p) => p.id === usualId);
  return [...first, ...ranked.filter((p) => p.id !== usualId)].map((product) => ({ product, usual: product.id === usualId }));
}

/** "$3.49", "$0.29 each", "$4.99 /lb" → 3.49, 0.29, 4.99; nothing readable → null. */
export function priceOf(s: string): number | null {
  const m = String(s ?? "").match(/\$\s*(\d+(?:\.\d{1,2})?)/);
  return m ? Number(m[1]) : null;
}

/** The cart's total, and whether it's only an estimate (something sold by weight, or a price that couldn't be read). */
export function cartTotal(cart: CartLine[]): { total: number; estimate: boolean } {
  let total = 0, estimate = false;
  for (const l of cart) {
    // A product Safeway can't fill (its cart page says "Out of Stock", Dec 2) isn't charged.
    if (l.unavailable) continue;
    const p = priceOf(l.price);
    if (p === null) { estimate = true; continue; }
    if (/lb|per\b|\/\s*oz/i.test(l.price)) estimate = true;
    total += p * l.qty;
  }
  return { total: Math.round(total * 100) / 100, estimate };
}

export const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * Where Find's Next goes from item `from`: the next item with nothing in the cart yet, else the first such item before
 * it, else -1 (everything's in the cart: the cart is next).
 */
export function nextAfter(items: FindItem[], cart: CartLine[], from: number): number {
  const after = nextToFind(items, cart, from);
  if (after >= 0) return after;
  const before = items.findIndex((it, i) => i < from && !qtyFor(cart, it.id));
  return before;
}

const FRACTIONS: Record<string, string> = { "1/2": "½", "1/4": "¼", "3/4": "¾", "1/3": "⅓", "2/3": "⅔", "1/8": "⅛" };

/**
 * A list item's amount as a row shows it: always, as the recipe says it (Sam, Nov 14: "always show"; it used to hide
 * spoons, package sizes and counts the cart seemed to cover). Only tidied: the recipe's name in brackets off, and
 * fractions as ½. "1 1/2 lb (Tacos)" → "1½ lb", "2 tbsp" → "2 tbsp".
 */
export function shownAmount(quantity: string): string {
  const q = String(quantity ?? "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  return q.replace(/\b(\d+)\s+(\d\/\d)\b/g, (m, n, f) => (FRACTIONS[f] ? `${n}${FRACTIONS[f]}` : m)).replace(/\b\d\/\d\b/g, (m) => FRACTIONS[m] ?? m);
}

/** A product's newest tap while a change is on its way (`setQty`). */
export type Ask = { p: Product; qty: number; query: string; forItem: { id: string; item: string } | null; how?: { alt?: string; on?: "cart" } };
/** A tap on top of the one before it: the newest number and words, the list item and the cart page from either. */
export function askOf(was: Ask | undefined, now: Ask): Ask {
  if (!was) return now;
  const on = was.how?.on === "cart" || now.how?.on === "cart";
  const how = was.how || now.how ? { ...was.how, ...now.how, ...(on && { on: "cart" as const }) } : undefined;
  return { ...now, query: now.query || was.query, forItem: now.forItem ?? was.forItem, how };
}

/**
 * An add the helper couldn't do because Safeway didn't show the product (Matt, Dec 2: a remembered almond milk Safeway
 * was out of didn't come up on its search, and three + taps failed with only "Try again"): searched for from a list
 * item's row, Find or Add favorites (not on the cart page, where it's listed), the product is gone from Safeway for now.
 * Its row forgets it and shows Find, and the alert says so by name.
 */
export function goneFromSafeway(error: string, ask: { qty: number; how?: Ask["how"] }): boolean {
  return error === "not-found" && ask.qty > 0 && ask.how?.on !== "cart";
}
export const goneText = (name: string) => `Safeway isn't showing ${name.trim() || "that product"} right now, so it wasn't added. Tap Find to choose another.`;

/**
 * Plain words for a change Safeway didn't take (Nov 23: an Add left the cart as it was and the phone said only that it
 * didn't take all): Safeway's own words when it said something, or that nothing changed.
 */
export function notTaken(result: Record<string, unknown>, wanted?: number): string {
  const said = typeof result.said === "string" ? result.said.trim() : "";
  // A take-out Safeway didn't take (Sam, Nov 24 night: the bread came back with words about adding).
  if (wanted === 0) return said && result.why === "said" ? `Safeway kept it in the cart. It said: “${said}”` : "Safeway still has it in the cart: taking it out didn't go through. Try again.";
  if (result.why === "said" && said) return `Safeway didn't add it. It said: “${said}”`;
  if (result.why === "not-added") return "Safeway didn't add it: nothing changed on its page. Look at the Safeway tab on the computer, then try again.";
  if (result.why === "no-add") return "Safeway shows no Add for that just now. Try again in a minute.";
  return "Safeway didn't take all of that. The cart shows what's there now.";
}
