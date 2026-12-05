// npm run dev:live (Dec 4): no passcode on Matt's Mac only, and nothing there reaches Safeway or ordering.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("web-push", () => ({ default: { sendNotification: sent } }));

import { authorized, LOCAL_LIVE_OFF } from "./auth";
import { checkPasscode, resetLockout } from "./ops/lockout";
import { resetKv } from "./kv";
import { queueJob, recentJobs, resetJobs, savePush } from "./jobs";
import { wakeHelper } from "./push";
import { serverOn } from "./checkout";
import * as jobsRoute from "@/app/api/safeway/jobs/route";
import * as checkoutRoute from "@/app/api/checkout/route";
import * as passkeyRoute from "@/app/api/checkout/passkey/route";

const req = (passcode = "") => new Request("http://x/api/list", { headers: { "x-passcode": passcode, "x-real-ip": "1.2.3.9" } });
const post = (url: string, b: unknown) => new Request(`http://x${url}`, { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json", "x-real-ip": "1.2.3.9" } });
const live = () => { vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("LOCAL_LIVE", "1"); };

beforeEach(() => { resetKv(); resetLockout(); resetJobs(); sent.mockClear(); vi.stubEnv("HOUSEHOLD_PASSCODE", "right-one"); });
afterEach(() => vi.unstubAllEnvs());

describe("the passcode under npm run dev:live", () => {
  it("is skipped only by a dev server with the script's flag; a production build with the flags set still asks", async () => {
    expect(authorized(req("right-one"))).toBe(true);
    expect(authorized(req())).toBe(false);
    vi.stubEnv("LOCAL_LIVE", "1");
    vi.stubEnv("NEXT_PUBLIC_LOCAL_LIVE", "1");
    vi.stubEnv("NODE_ENV", "production"); // a Vercel build with the flags somehow set
    expect(authorized(req())).toBe(false);
    expect((await checkPasscode(req())).ok).toBe(false);
    vi.stubEnv("NODE_ENV", "test");
    expect(authorized(req())).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    expect(authorized(req())).toBe(true);
    expect(await checkPasscode(req())).toEqual({ ok: true, prove: false });
    vi.stubEnv("LOCAL_LIVE", "");
    expect(authorized(req())).toBe(false);
  });
});

describe("Safeway and ordering under npm run dev:live", () => {
  const keys = () => { vi.stubEnv("VAPID_PUBLIC_KEY", "pub"); vi.stubEnv("VAPID_PRIVATE_KEY", "priv"); vi.stubEnv("VAPID_SUBJECT", "mailto:x@example.com"); };

  it("never wakes the helper", async () => {
    keys();
    await savePush({ key: "pub", sub: { endpoint: "https://push.example/1", keys: { p256dh: "a", auth: "b" } } } as never);
    await wakeHelper();
    expect(sent).toHaveBeenCalledTimes(1); // the push is set up: outside dev:live it's sent
    live();
    await wakeHelper();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("queues nothing for the helper, from the app or the route", async () => {
    live();
    await expect(queueJob("cart", {})).rejects.toThrow(LOCAL_LIVE_OFF);
    const r = await jobsRoute.POST(post("/api/safeway/jobs", { op: "queue", kind: "search", query: "milk", from: "app" }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe(LOCAL_LIVE_OFF);
    expect(await recentJobs()).toEqual([]);
    expect(sent).not.toHaveBeenCalled();
  });

  it("keeps ordering closed: no real orders, no test runs, no settings or Face ID changes", async () => {
    vi.stubEnv("CHECKOUT_ENABLED", "on");
    expect(serverOn()).toBe(true);
    live();
    expect(serverOn()).toBe(false);
    for (const b of [{ op: "prepare" }, { op: "test-run", approvalId: "x" }, { op: "place", approvalId: "x" }, { on: true, limitCents: 100 }]) {
      const r = await checkoutRoute.POST(post("/api/checkout", b));
      expect(r.status, JSON.stringify(b)).toBe(400);
      expect((await r.json()).error).toBe(LOCAL_LIVE_OFF);
    }
    const r = await passkeyRoute.POST(post("/api/checkout/passkey", { op: "register-options" }));
    expect((await r.json()).error).toBe(LOCAL_LIVE_OFF);
    expect(await recentJobs()).toEqual([]);
  });
});
