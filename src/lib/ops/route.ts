// What every API route does the same way (Nov 19): the passcode (with the wrong-guess limit, lockout.ts), reading the
// body, the friendly answer when something fails (unexpected failures also go to the owner's error list, errors.ts),
// slow answers noted in the same list (Dec 4), and answers that are never cached.
import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import { unauthorized } from "../auth";
import { AppError } from "../errors";
import { friendly } from "../friendly";
import { outside } from "../store/tabs";
import { messageOf, pathOf, recordError } from "./errors";
import { checkPasscode, deviceCookie, LOCKED } from "./lockout";

export const noStore = { headers: { "cache-control": "no-store" } };

/** A string from the body, on one line and cut to `max` (anything else is ""). */
export const clean = (s: unknown, max = 80) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The request's JSON body, or null when it has none or it can't be read. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a body is checked field by field where it's used
export const body = (req: Request): Promise<any> => req.json().catch(() => null);

/** A 400 with a message written for people ("Unknown change."). */
export const refuse = (error: string) => Response.json({ error }, { status: 400, ...noStore });

/** An unexpected failure, sent to the error list once the answer has gone. */
export function report(e: unknown, req: Request, where?: string) {
  const entry = {
    route: req.url, method: req.method, message: messageOf(e), where,
    digest: typeof e === "object" && e !== null && "digest" in e ? String((e as { digest: unknown }).digest) : undefined,
  };
  const save = () => outside(() => recordError(entry)).catch((x) => console.error("couldn't record an error", x));
  try { after(save); } catch { void save(); } // outside a request (tests)
}

/**
 * Slow answers reach the owner too (Dec 4): an answer that took SLOW_MS or more is added to the error list as
 * "Slow: N ms", read with scripts/errors.mjs, so the phones' waits are measured like everything else. One second: on
 * Dec 4 every answer on Dev came back in 150-830 ms measured at the browser (network included), so a second of the
 * server's own time is already several times normal. Routes that wait on purpose (the helper's jobs, checkout, reading
 * a recipe from a link) are left out.
 */
export const SLOW_MS = 1_000;
const WAITS_ON_PURPOSE = new Set(["/api/safeway/jobs", "/api/checkout", "/api/recipes/read"]);
const slowCtx = new AsyncLocalStorage<{ skip: boolean }>();
/** Suppresses the slow-route note for this request when a read waited on an external cold lookup (e.g. Gemini filing). */
export function skipSlow() {
  const s = slowCtx.getStore();
  if (s) s.skip = true;
}
export function noteIfSlow(req: Request, ms: number) {
  if (ms < SLOW_MS || WAITS_ON_PURPOSE.has(pathOf(req.url)) || slowCtx.getStore()?.skip) return;
  const save = () => outside(() => recordError({ route: req.url, method: req.method, message: `Slow: ${Math.round(ms)} ms`, where: "slow" }))
    .catch((x) => console.error("couldn't record a slow answer", x));
  try { after(save); } catch { void save(); } // outside a request (tests)
}

/** What a person sees when something goes wrong: an AppError as written (400), anything else a plain "try again" (502). */
export function failed(e: unknown, req: Request): Response {
  if (!(e instanceof AppError)) report(e, req);
  return Response.json({ error: friendly(e) }, { status: e instanceof AppError ? 400 : 502, ...noStore });
}

/** The answer with this phone's device proof set (lockout.ts), copied when its headers can't be changed. */
function proved(res: Response): Response {
  try { res.headers.append("set-cookie", deviceCookie()); return res; } catch {
    const copy = new Response(res.body, res);
    copy.headers.append("set-cookie", deviceCookie());
    return copy;
  }
}

/**
 * A route's handler with the passcode checked first and failures answered by `failed`. A wrong passcode is a 401 (the
 * app goes back to the passcode screen); an address with too many wrong ones is a 429 with a plain message, which never
 * signs anyone out.
 */
export function api(fn: (req: Request) => Promise<Response> | Response): (req: Request) => Promise<Response> {
  return (req) => slowCtx.run({ skip: false }, async () => {
    const v = await checkPasscode(req);
    if (!v.ok) return v.status === 429 ? Response.json({ error: LOCKED }, { status: 429, ...noStore }) : unauthorized();
    let res: Response;
    const started = Date.now();
    try { res = await fn(req); } catch (e) { res = failed(e, req); }
    noteIfSlow(req, Date.now() - started);
    if (!res.headers.has("cache-control")) {
      try { res.headers.set("cache-control", "no-store"); } catch {
        const copy = new Response(res.body, res);
        copy.headers.set("cache-control", "no-store");
        res = copy;
      }
    }
    return v.prove ? proved(res) : res;
  });
}
