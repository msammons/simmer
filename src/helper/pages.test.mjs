// How many Safeway pages the helper loads, and how long it takes, getting Safeway ready (Matt, Dec 2: "I also see pages
// loading multiple times. i wonder if this flow is clean and efficient. does it work well from a cold start?"). Each
// path below runs the helper's own files against the stand-in Safeway (world.mjs) on a fake clock, with every page taking
// 1.2 s to load, and counts the pages Chrome loaded (redirects included) and the seconds, so a step that comes back, or a
// wait that sits out its limit, fails here. The numbers are the stand-in's, not safeway.com's: what they guard is the
// count and the shape.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, OUR_STREET, PAGE, SAM, SETTINGS, WINDOW } from "./world.mjs";

let world, helper, ids = 0;
const STORE = `Safeway ${OUR_STREET} Petaluma, CA 00000`;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date("2026-12-02T18:00:00Z"));
  world = makeWorld();
  world.load = 1200;
  world.inject = 100;
  world.open();
  helper = world.start();
});
afterEach(() => { world.stopHelper(); vi.clearAllTimers(); vi.useRealTimers(); });

async function drive(p, limit = 600_000) {
  let done = false, value, error;
  p.then((v) => { done = true; value = v; }, (e) => { done = true; error = e; });
  const t0 = Date.now();
  while (!done && Date.now() - t0 < limit) await vi.advanceTimersByTimeAsync(100);
  if (error) throw error;
  if (!done) throw new Error(`still going after ${limit} ms`);
  return { value, ms: Date.now() - t0 };
}
/** One job as Simmer sends it (the household's store and Google account), its pages loaded and its seconds. */
async function measure(kind, args = {}) {
  const from = world.shop.loads.length;
  const { value, ms } = await drive(helper.runJob({ id: `p${++ids}`, kind, args, page: PAGE, settings: SETTINGS, store: STORE, google: SAM }, null));
  return { value, loads: world.shop.loads.slice(from), s: Math.round(ms / 100) / 10 };
}
const settle = () => vi.advanceTimersByTimeAsync(3000);
const ready = () => { world.shop.cart = { "960001": 1 }; world.shop.checkoutButton = true; world.shop.checkoutFor = "pickup"; };
/** Signed in, Pickup chosen at the household's store. */
const pickupChosen = () => { world.note({ userType: "C", preference: "Dug" }); world.shop.box = { selected: OUR_STREET, mode: "Dug" }; };
/** Signed in, Safeway has forgotten Pickup: its note says a customer with no choice, and the cart sends the tab home. */
const pickupForgotten = () => { world.note({ userType: "C", preference: "" }); world.shop.box = { selected: "", mode: "" }; world.shop.cartGone = true; };
/** Signed out, Pickup forgotten once signed in again; Google lists Sam's account. */
const signedOut = () => {
  world.note(null); world.shop.box = { selected: "", mode: "" };
  Object.assign(world.shop, { signedIn: false, sessionGone: true, cartGone: true, forgets: true, google: { accounts: [SAM] } });
};
/** A cold start: Chrome just opened, no Safeway tab. */
const cold = async () => { world.closeTab(); await settle(); };

const report = [];
afterEach(() => { if (report.length && process.env.SHOW_PAGES) console.log(report.join("\n")); report.length = 0; });
const note = (name, m) => report.push(`${name.padEnd(48)} ${String(m.loads.length).padStart(2)} loads ${String(m.s).padStart(5)} s  ${m.loads.join(" ")}`);

describe("warm start: signed in, Pickup chosen", () => {
  beforeEach(pickupChosen);

  it("a cart read with the tab on the cart already reads it where it stands", async () => {
    ready();
    await measure("cart");
    const m = await measure("cart");
    note("warm cart, tab on the cart", m);
    expect(m.value.result.products.map((p) => p.id)).toEqual(["960001"]);
    expect(m.loads).toEqual([]);
  });

  it("a cart read with the tab on another page loads the cart once", async () => {
    ready();
    const m = await measure("cart");
    note("warm cart, tab on the home page", m);
    expect(m.loads).toEqual(["/erums/cart"]);
  });

  it("getting ready, then the time picked, after a cart read", async () => {
    ready();
    await measure("cart");
    const list = await measure("checkoutPrepare", { list: true });
    note("warm get ready (times)", list);
    expect(list.value.result.stopped).toBe("times");
    expect(list.loads).toEqual(["/erums/cart", "/erums/checkout"]);
    const pick = await measure("checkoutPrepare", { windowId: WINDOW, bagsOwn: null });
    note("warm get ready (time picked)", pick);
    expect(pick.value.result.stopped).toBe("ready");
    expect(pick.loads).toEqual(["/erums/checkout"]);
  });
});

describe("cold start: no Safeway tab", () => {
  it("signed in, Pickup chosen", async () => {
    pickupChosen(); ready(); await cold();
    const m = await measure("cart");
    note("cold cart, all set", m);
    expect(m.value.result.signedIn).toBe(true);
    // A new tab opens blank: Safeway's home page isn't loaded first (Dec 2; it was, on every cold start).
    expect(m.loads).toEqual(["/erums/cart"]);
    expect(m.s).toBeLessThan(2.5);
  });

  it("signed in, Pickup forgotten: switched, then the cart read", async () => {
    pickupForgotten(); ready(); await cold();
    const m = await measure("cart");
    note("cold cart, Pickup forgotten", m);
    expect(m.value.result).toMatchObject({ signedIn: true });
    expect(m.value.result.noPickup).toBeUndefined();
    expect(world.shop.presses[`select ${OUR_STREET}`]).toBe(1);
    // Sent home with the note saying Pickup not chosen: switched at once on the home page Safeway sent the tab to, then
    // the cart (Dec 2; it opened the cart a second time first, and loaded the home page again for the switch).
    expect(m.loads).toEqual(["/erums/cart", "/", "/erums/cart"]);
    expect(m.s).toBeLessThan(6);
  });

  it("signed in, Pickup forgotten, a note that doesn't say customer (Nov 24): switched, then the cart read", async () => {
    pickupForgotten(); world.note({ userType: "G", preference: "" }); world.shop.box.quietNote = true; ready(); await cold();
    const m = await measure("cart");
    note("cold cart, Pickup forgotten, guest note", m);
    expect(m.value.result).toMatchObject({ signedIn: true });
    expect(world.shop.presses[`select ${OUR_STREET}`]).toBe(1);
    // Nothing says signed in, so Safeway's sign-in page is asked first (it sends a signed-in tab home), then the switch.
    expect(m.loads).toEqual(["/erums/cart", "/", "/account/sign-in.html", "/", "/erums/cart", "/", "/erums/cart"]);
    expect(m.s).toBeLessThan(12);
  });

  it("signed in, the cart page stays put asking Delivery or Pickup (Dec 1): switched, then the cart read", async () => {
    world.note({ userType: "C", preference: "" }); world.shop.box = { selected: "", mode: "" }; world.shop.cartStuck = true; ready(); await cold();
    const m = await measure("cart");
    note("cold cart, cart page stuck on the box", m);
    expect(m.value.result).toMatchObject({ signedIn: true });
    expect(m.loads).toEqual(["/erums/cart", "/", "/erums/cart"]);
    // The stuck page is watched its whole 10 s before the note is read: kept (a slow cart page must not be switched).
    expect(m.s).toBeLessThan(16);
  });

  it("signed out, Pickup forgotten once signed in: Google, the switch, then the cart read", async () => {
    signedOut(); ready(); await cold();
    const m = await measure("cart");
    note("cold cart, signed out", m);
    expect(m.value.result).toMatchObject({ signedIn: true });
    expect(m.value.result.products.map((p) => p.id)).toEqual(["960001"]);
    expect(world.shop.presses[`select ${OUR_STREET}`]).toBe(1);
    expect(world.shop.presses[`google ${SAM}`]).toBe(1);
    // No switch before signing in (it was made as a guest, then undone by signing in), the cart once before Google.
    expect(m.loads).toEqual(["/erums/cart", "/", "/account/sign-in.html", `/oauth2/x/v1/authorize?idp=google`, "/v3/signin/accountchooser?flowName=GlifWebSignIn",
      "/bin/safeway/unified/sso/authorize?code=ok", "/", "/erums/cart", "/", "/erums/cart"]);
    expect(m.s).toBeLessThan(16);
  });

  it("signed out: the cart read, then getting ready", async () => {
    signedOut(); ready(); await cold();
    const cart = await measure("cart");
    const list = await measure("checkoutPrepare", { list: true });
    note("cold signed out, then get ready (times)", list);
    expect(cart.value.result.signedIn).toBe(true);
    expect(list.value.result.stopped).toBe("times");
    expect(list.loads).toEqual(["/erums/cart", "/erums/checkout"]);
  });

  it("Pickup forgotten, getting ready first: switched, then Checkout", async () => {
    pickupForgotten(); ready(); await cold();
    const m = await measure("checkoutPrepare", { list: true });
    note("cold get ready, Pickup forgotten", m);
    expect(m.value.result.stopped).toBe("times");
    expect(world.shop.presses[`select ${OUR_STREET}`]).toBe(1);
    expect(m.loads).toEqual(["/erums/cart", "/", "/erums/cart", "/erums/checkout"]);
  });

  it("the cart page stuck on the box (Dec 1), getting ready first: switched, then Checkout", async () => {
    world.note({ userType: "C", preference: "" }); world.shop.box = { selected: "", mode: "" }; world.shop.cartStuck = true; ready(); await cold();
    const m = await measure("checkoutPrepare", { list: true });
    note("cold get ready, cart page stuck on the box", m);
    // Dec 2: getting ready stopped "no button to press" here, and Pickup had to be chosen by hand.
    expect(m.value.result.stopped).toBe("times");
    expect(world.shop.presses[`select ${OUR_STREET}`]).toBe(1);
    expect(m.loads).toEqual(["/erums/cart", "/", "/erums/cart", "/erums/checkout"]);
  });
});

describe("the independent review's cases (Dec 2)", () => {
  it("getting ready signed out, sent home with no customer's note: stops, nothing pressed (no guest's switch)", async () => {
    signedOut(); ready(); await cold();
    const m = await measure("checkoutPrepare", { list: true });
    expect(m.value.result.stopped).not.toBe("times");
    expect(world.shop.presses).toEqual({});
  });

  it("a switch that doesn't take before Google isn't pressed again in the job's run after it", async () => {
    pickupForgotten(); world.shop.box.noTake = true; world.shop.signInAtOnce = true; ready(); await cold();
    const m = await measure("cart");
    expect(m.value.result.noPickup).toBe(true);
    expect(world.shop.presses[`select ${OUR_STREET}`]).toBe(1);
  });

  it("a blank tab a job left behind is used by the next job, not another opened", async () => {
    pickupChosen(); ready(); await cold();
    const none = await measure("checkoutDry", {});
    expect(none.value.result.stopped).toBe("no window");
    expect(world.tab().url).toBe("about:blank");
    const m = await measure("cart");
    expect(m.loads).toEqual(["/erums/cart"]);
    expect(m.value.result.products.map((p) => p.id)).toEqual(["960001"]);
    expect(world.creates).toBe(1);
  });
});
