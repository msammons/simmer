import { loadProduct } from "@/lib/product-load";
import { api, noStore } from "@/lib/ops/route";

/**
 * GET ?id=<Safeway product number>: the product's details from Safeway's own product page (lib/product-load.ts), kept
 * on the server once read; `product` is null when there are none to show (the sheet then shows what it already has).
 */
export const GET = api(async (req) => {
  const id = new URL(req.url).searchParams.get("id");
  return Response.json({ product: await loadProduct(id) }, noStore);
});
