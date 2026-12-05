import { timingSafeEqual } from "node:crypto";

/** Household passcode check. Every API route except the calendar file requires it. */
export function authorized(req: Request): boolean {
  if (localLive()) return true;
  const expected = process.env.HOUSEHOLD_PASSCODE;
  if (!expected) return false; // fail closed: no passcode configured, no access
  const given = req.headers.get("x-passcode") ?? "";
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const unauthorized = () => Response.json({ error: "Wrong passcode." }, { status: 401, headers: { "cache-control": "no-store" } });

/** The only data `npm run dev:live` may ever open: Dev's, never the household's "simmer". */
export const LOCAL_LIVE_PREFIX = "simmer-test";

/**
 * `npm run dev:live` on Matt's Mac (scripts/dev-live.mjs, Dec 4): the app against Dev's data with no passcode asked, so
 * agents and Matt see a change with real data before it ships. Both gates must hold: a dev server (never a Vercel build,
 * where NODE_ENV is production) and the flag only that script sets. It listens on this Mac alone (127.0.0.1). Under it
 * nothing reaches Safeway: no helper wake-ups (push.ts), no helper jobs (jobs.ts), no ordering (checkout.ts, the route).
 */
export const localLive = () => process.env.NODE_ENV === "development" && process.env.LOCAL_LIVE === "1";

/** Words for whatever reaches Safeway when tapped under dev:live. */
export const LOCAL_LIVE_OFF = "Safeway and ordering are off on this Mac.";
