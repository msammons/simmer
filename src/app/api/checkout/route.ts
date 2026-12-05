import { loadSettings, serverOn } from "@/lib/checkout";
import { addWaiting, answerOf, changeSettings, passkeyCount } from "@/lib/passkeys";
import { approve, followOrder, followTestRun, lookUp, pickupTimes, placeOrder, prepare, testRun } from "@/lib/checkout-run";
import { LOCAL_LIVE_OFF, localLive } from "@/lib/auth";
import { api, body, clean as text, failed, noStore, refuse } from "@/lib/ops/route";

// Getting ready and test runs wait on the helper up to 20 s per request (the sheet asks again while it's going).
export const maxDuration = 60;


/**
 * GET: ordering's settings (docs/CHECKOUT.md), whether the server allows ordering at all, and how many phones have Face
 * ID set up for it (Nov 12), and the code of a new phone waiting to be approved, so Settings → Ordering loads in one go.
 */
export const GET = api(async () => {
  const [settings, faceId, adding] = await Promise.all([loadSettings(), passkeyCount(), addWaiting()]);
  return Response.json({ settings, server: serverOn(), faceId, adding }, noStore);
});

/**
 * POST { on, limitCents, store, card, faceId? }: ordering's settings. Anything unreadable is saved as off / $0. Turning
 * on, raising the limit, or changing the store or card needs `faceId`, a Face ID check's answer (Sam, Nov 13); without
 * a good one the change is refused and nothing is saved.
 */
export const POST = api(async (req) => {
  if (localLive()) return refuse(LOCAL_LIVE_OFF); // npm run dev:live: no settings, test runs or orders from Matt's Mac
  const b = await body(req);
  if (!b || typeof b !== "object") return refuse("Unknown change.");
  if (b.op === "prepare" || b.op === "approve" || b.op === "test-run" || b.op === "look" || b.op === "times" || b.op === "place") return run(req, b);
  if ("op" in b && b.op !== undefined) return refuse("Unknown change.");
  const r = await changeSettings(req, {
    on: b.on === true,
    limitCents: Number.isInteger(b.limitCents) ? b.limitCents : 0,
    store: text(b.store, 120),
    card: typeof b.card === "string" && /^\d{4}$/.test(b.card) ? b.card : "",
  }, answerOf(b.faceId));
  if (!r.ok) return refuse(r.why);
  return Response.json({ settings: r.settings, server: serverOn() }, noStore);
});

/** A pickup window's id as Safeway builds it ("9999SAT20261114REGULARDUG18001900-2026-11-14"). */
const windowId = (s: unknown) => (typeof s === "string" && /^[A-Za-z0-9:-]{10,120}$/.test(s) ? s : "");
const id = (s: unknown) => (typeof s === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(s) ? s : "");

/**
 * Test runs (docs/CHECKOUT.md phase 2, Nov 13). prepare { windowId, bagsOwn? } or { jobId } (following): getting ready with a pickup time → the figures and what
 * stops them (with its preparedId), or { waiting: jobId }. approve { faceId, preparedId }: Face ID approves exactly that
 * reading's figures → { ok, approvalId } or
 * { ok: false, reasons }. test-run { approvalId } or { jobId } (following): → { ok, would } or { ok: false, reasons }, or
 * { waiting: jobId }. look { jobId? }: the store and card Safeway's checkout shows, to pick (Nov 14) → { store, card } or
 * { waiting: jobId }. place { approvalId, totalCents, window } (what the sheet showed, Nov 19) or { jobId } (following):
 * placing for real, only as approved.
 */
async function run(req: Request, b: Record<string, unknown>) {
  try {
    // `since` (Nov 23): the step time the phone already shows, so following answers as soon as the helper's step changes.
    const since = typeof b.since === "string" ? text(b.since, 40) : undefined;
    const out = b.op === "look" ? await lookUp(id(b.jobId) || undefined, undefined, since)
      : b.op === "times" ? await pickupTimes(id(b.jobId) || undefined, text(b.day, 80) || undefined, undefined, since)
      : b.op === "prepare" ? await prepare(id(b.jobId) || undefined, windowId(b.windowId) || undefined, undefined, typeof b.bagsOwn === "boolean" ? b.bagsOwn : undefined, since)
      : b.op === "approve" ? await approve(req, answerOf(b.faceId), id(b.preparedId))
      // Placing for real (phase 3): only with an approval made with Face ID, or following the one started.
      : b.op === "place" ? (id(b.jobId) ? await followOrder(id(b.jobId), undefined, since) : await placeOrder(id(b.approvalId), { totalCents: Number.isInteger(b.totalCents) ? b.totalCents as number : null, window: text(b.window, 80) }))
      : id(b.jobId) ? await followTestRun(id(b.jobId), undefined, since) : await testRun(id(b.approvalId));
    return Response.json(out, noStore);
  } catch (e) {
    return failed(e, req);
  }
}
