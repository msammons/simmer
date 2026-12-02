import { helperStatus, safewayNoPickup, safewaySignedOut } from "@/lib/jobs";
import { forgetPicks, loadCart, loadPicks } from "@/lib/safeway";
import { api, body, clean, noStore, refuse } from "@/lib/ops/route";

/**
 * GET: the Safeway cart as Simmer knows it (what was added through Simmer), the picks (each item's usual product, with
 * its picture), when the helper on the computer last checked in whether it looks away (the latest job wasn't
 * taken or never reported, and none has worked since; Shop then makes Safeway's rows a checklist; `answering` is always
 * true, kept for screens that read it),
 * whether it's older than the one this Simmer ships, and whether Safeway was last seen signed out on the computer (or
 * signed in with Pickup not chosen, `noPickup`, Nov 23). Changes to the cart go through jobs
 * (/api/safeway/jobs, setQty), so they happen in the real Safeway cart first.
 */
export const GET = api(async () => {
  const [cart, picks, helper, signedOut, noPickup] = await Promise.all([loadCart(), loadPicks(), helperStatus(), safewaySignedOut(), safewayNoPickup()]);
  return Response.json({ cart, picks, answering: true, away: helper.away, seen: helper.seen, outdated: helper.outdated, signedOut, noPickup }, noStore);
});

/**
 * POST { op: "forget", productId, item }: Remove on a product Safeway is out of (Dec 2) forgets it as the pick for every
 * item, and the row's own pick, so the row shows Find again. The cart change itself goes through a setQty job.
 */
export const POST = api(async (req) => {
  const b = await body(req);
  const productId = clean(b?.productId, 20);
  if (b?.op !== "forget" || !/^\d+$/.test(productId)) return refuse("Unknown change.");
  await forgetPicks(productId, clean(b.item, 80));
  return Response.json({ picks: await loadPicks() }, noStore);
});
