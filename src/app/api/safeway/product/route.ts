import { keptProduct } from "@/lib/product-load";
import { api, noStore } from "@/lib/ops/route";

/**
 * GET ?id=<Safeway product number>: the product's details if they're kept (lib/product-load.ts). `kept` false: nothing
 * is kept yet, and the app asks the helper to read them (a "product" job).
 */
export const GET = api(async (req) => {
  const id = new URL(req.url).searchParams.get("id");
  return Response.json(await keptProduct(id), noStore);
});
