// A product's details, kept on the server so the next "More details" is quick for every phone. Safeway's bot check
// turns Simmer's server away (Dec 1: Vercel got "Request unsuccessful"), so the helper reads the product's page in the
// Safeway tab, only when "More details" is tapped (a "product" job, lib/jobs.ts), and what it read is kept here.
import { json, kv } from "./kv";
import { NS } from "./store/tabs";
import { productId, type ProductDetails } from "./product";

// v2 (Dec 1): unit price, aisle and stars added, the maker's address dropped; details kept before then are read afresh.
const KEY = `${NS}:product2:`;
const KEEP_S = 14 * 24 * 3600; // a product's details hardly change; two weeks, then read afresh
const MISS_S = 3600; // a page with no product on it, an hour

type Kept = { p: ProductDetails | null };

/** What's kept for a product: `kept` false when nothing is (read it), else its details (null: Safeway had none). */
export async function keptProduct(raw: unknown): Promise<{ kept: boolean; product: ProductDetails | null }> {
  const id = productId(raw);
  if (!id) return { kept: true, product: null };
  const k = await kv().get(KEY + id).then((v) => json<Kept>(v)).catch(() => null);
  return k ? { kept: true, product: k.p } : { kept: false, product: null };
}

/** Keeps what the helper read for a product (null: its page had no product). Throws nothing. */
export async function keepProduct(id: string, p: ProductDetails | null): Promise<void> {
  if (!productId(id)) return;
  await kv().set(KEY + id, JSON.stringify({ p } satisfies Kept), { ex: p ? KEEP_S : MISS_S }).catch(() => {});
}
