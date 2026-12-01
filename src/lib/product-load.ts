// A product's details from Safeway's public product page (lib/product.ts reads it), kept on the server so the next open
// is quick for every phone. Read only when a details sheet opens: nothing runs on its own. No sign-in is needed, so the
// helper isn't involved. A page that doesn't come back is remembered for a short while, so a product Safeway won't show
// isn't asked for again on every open.
import { json, kv } from "./kv";
import { PAGE } from "./safeway-helper.mjs";
import { NS } from "./store/tabs";
import { productId, readProductPage, type ProductDetails } from "./product";

// v2 (Dec 1): unit price, aisle and stars added, the maker's address dropped; details kept before then are read afresh.
const KEY = `${NS}:product2:`;
const KEEP_S = 14 * 24 * 3600; // a product's details hardly change; two weeks, then read afresh
const MISS_S = 3600;
/** Where Safeway lists one product; it sends the page on to the product's own address, which is followed. */
export const pageOf = (id: string) => `${PAGE.site}${PAGE.productPath.replace("{id}", id)}`;

type Kept = { p: ProductDetails | null };

/** Reads Safeway's page for one product: its details, or null when Safeway didn't show it. */
async function fromSafeway(id: string, fetcher: typeof fetch): Promise<ProductDetails | null> {
  try {
    // Asked plainly, with no browser-like headers: Nov 30, a browser's Accept and Accept-Language with a server's
    // connection got Safeway's "Pardon Our Interruption" page instead of the product.
    const r = await fetcher(pageOf(id), { redirect: "follow", signal: AbortSignal.timeout(9000) });
    if (!r.ok) return null;
    return readProductPage(await r.text(), id);
  } catch {
    return null; // didn't answer in time, or couldn't be reached
  }
}

/** A product's details, kept or read now; null when there are none to show. Throws nothing. */
export async function loadProduct(raw: unknown, fetcher: typeof fetch = fetch): Promise<ProductDetails | null> {
  const id = productId(raw);
  if (!id) return null;
  const kept = await kv().get(KEY + id).then((v) => json<Kept>(v)).catch(() => null);
  if (kept) return kept.p;
  const p = await fromSafeway(id, fetcher);
  await kv().set(KEY + id, JSON.stringify({ p } satisfies Kept), { ex: p ? KEEP_S : MISS_S }).catch(() => {});
  return p;
}
