// The helper's hands on safeway.com: Simmer queues small jobs (search, set a product's quantity in the cart, or read a
// page so Simmer can learn how Safeway builds it), and this does one at a time in a Safeway tab, using the page details
// each job carries (`PAGE` in Simmer's src/lib/safeway-helper.mjs). It only opens Safeway's pages and presses Safeway's
// own buttons, at a person's pace. Signed out, it signs Sam in through Google once (Sam, Nov 24: "Yes build it"; it
// never types a password or code), and failing that opens Safeway's sign-in page for him and waits.
// Checkout (getting ready, test runs, placing) follows docs/CHECKOUT.md step by step; every wait watches the page or
// Chrome's own events, with one limit (Nov 14, and the last pauses gone Nov 19).
import { safewayPage } from "./page.js";
import { googlePage, servicePage } from "./google.js";

export const SAFEWAY = "https://www.safeway.com";
const SIGN_IN = `${SAFEWAY}/account/sign-in.html`;
const BLANK = "about:blank";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const store = {
  get: async (k, d) => (await chrome.storage.local.get(k))[k] ?? d,
  set: (k, v) => chrome.storage.local.set({ [k]: v }),
};

export class WrongPasscode extends Error {}

/**
 * A call to Simmer, at the address and with the passcode typed at setup (neither is in this public code). `ms`: given up
 * after that long (Nov 19, review: "may I press?" could hang with no limit).
 */
export async function simmer(method, body, path, ms = 0) {
  const [address, passcode] = [await store.get("address", ""), await store.get("passcode", "")];
  let res;
  try {
    res = await fetch(`${address}${path}`, {
      method, cache: "no-store", ...(ms > 0 && { signal: AbortSignal.timeout(ms) }),
      headers: { "x-passcode": passcode, ...(body && { "content-type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
    });
  } catch { throw new Error("No connection. Try again in a minute."); }
  if (res.status === 401) throw new WrongPasscode("Wrong passcode.");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "That didn't load. Try again in a minute.");
  return data;
}

/**
 * Progress (Nov 23, Sam: "some sort of status message saying what the app is doing as it goes"): the step a job is at,
 * told to Simmer as a short key with this computer's time, for the phone to say in words and for timing each step.
 * Fire and forget: never awaited, given up after 3 s, and a failure is dropped, so it can never fail or slow the job.
 * A read-only message to Simmer; it presses nothing on Safeway. The same step twice in a row is told once.
 */
let stepJob = null, lastStep = "";
function step(key) {
  if (!stepJob || key === lastStep) return;
  lastStep = key;
  simmer("POST", { op: "step", id: stepJob, step: key, at: Date.now() }, "/api/safeway/jobs", 3000).catch(() => {});
}

/**
 * A Safeway tab to work in: one in the panel's window when it's open there, else any, else a new one. It's never brought
 * to the front, and a new one opens behind (Sam brings it forward when he wants to, Oct 31). A new one opens blank (Dec
 * 2, Sam: "I also see pages loading multiple times"): every job opens the page it needs at once, so Safeway's home page
 * loading first was one page more on every cold start.
 */
async function safewayTab(windowId) {
  const inPanel = windowId != null;
  const [here] = inPanel ? await chrome.tabs.query({ url: `${SAFEWAY}/*`, windowId }) : [];
  const [open] = here ? [here] : await chrome.tabs.query({ url: `${SAFEWAY}/*` });
  if (open) return open.id;
  // The tab this opened blank, when a job ended before sending it to Safeway (review, Dec 2): used again, not another.
  const kept = (await chrome.storage.session.get("blankTab").catch(() => ({}))).blankTab;
  const was = kept != null ? await chrome.tabs.get(kept).catch(() => null) : null;
  if (was && (!inPanel || was.windowId === windowId) && /^about:blank/.test(was.url || was.pendingUrl || "about:blank")) return was.id;
  const keep = async (id) => { await chrome.storage.session.set({ blankTab: id }).catch(() => {}); return id; };
  // The panel's window may be gone (closed since; Nov 12, searches "failed" at once): then any window will do.
  try { return await keep((await chrome.tabs.create({ url: BLANK, active: false, ...(inPanel && { windowId }) })).id); }
  catch {
    if (inPanel) {
      await chrome.storage.session.remove("panelWindow").catch(() => {});
      try { return await keep((await chrome.tabs.create({ url: BLANK, active: false })).id); } catch { /* no window at all */ }
    }
    // Chrome running with every window closed (Nov 17: every job failed with "No current window"): open a window of
    // its own for Safeway, without taking the focus.
    const w = await chrome.windows.create({ url: BLANK, focused: false });
    return keep(w.tabs[0].id);
  }
}

/** Slice duration for tab waits so Chrome's MV3 30s service-worker idle timer never expires mid-wait. */
const SLICE_MS = 15_000;

/**
 * Opens `url` in the tab and waits for it to load. Only a load that started after asking counts (Nov 23: when Safeway was
 * already taking the tab to another page, that page finishing was taken as this one loaded, and the job read the wrong page).
 */
function go(tabId, url) {
  return new Promise((resolve) => {
    let started = false, finished = false;
    const done = () => { if (finished) return; finished = true; chrome.tabs.onUpdated.removeListener(on); chrome.tabs.onRemoved?.removeListener(gone); clearTimeout(t); clearInterval(beat); resolve(); };
    // A tab just opened blank (safewayTab) can still be finishing about:blank: that load isn't this one (Dec 2).
    const blank = (u) => String(u ?? "").startsWith("about:");
    const on = (id, info, tab) => { if (id !== tabId) return; if (info.status === "loading" && !blank(info.url)) started = true; else if (info.status === "complete" && started && !blank(tab?.url)) done(); };
    const gone = (id) => { if (id === tabId) done(); };
    const t = setTimeout(done, 30_000);
    const beat = setInterval(() => {
      chrome.tabs.get(tabId).then((tab) => { if (!tab || (started && tab.status === "complete" && !blank(tab.url))) done(); }, done);
    }, SLICE_MS);
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.onRemoved?.addListener(gone);
    Promise.resolve(chrome.tabs.update(tabId, { url })).catch(done);
  });
}

/**
 * Runs one action on the Safeway page, never for longer than its limit (Nov 21: a page that never answered held the
 * helper on one job for good, and every job behind it was given up). A watch gets its own time plus 10 s; anything
 * else 30 s. No answer in time is no answer (null), as when the page can't be reached.
 */
async function onPage(tabId, action, arg, page) {
  // The Pickup switch watches up to four steps of Safeway's (its header, the box, the Pickup pane, the Select taking).
  const limit = (action === "waitFor" ? Math.min(Number(arg?.ms) || 15000, 30000)
    : action === "choosePickup" ? 40000
    : action === "setQty" ? Math.min(90000, Math.max(40000, (Number(arg?.qty) || 1) * 8000))
    : 20000) + 10000;
  let t;
  const late = new Promise((done) => { t = setTimeout(() => done(null), limit); });
  try {
    const run = chrome.scripting.executeScript({ target: { tabId }, func: safewayPage, args: [action, arg, page] }).then(([r]) => r?.result ?? null, () => null);
    return await Promise.race([run, late]);
  } finally { clearTimeout(t); }
}

/**
 * Opens a page and waits for its products (or Safeway saying there are none). Safeway's search page can say "No search
 * results" for a moment while it's still building (Oct 31: "canned pumpkin" came back empty, then full the next time,
 * with the page's header not yet there), so "none" counts only once it has stayed that way for `noResultsHold`.
 */
async function open(tabId, url, page, settings, tries = settings.resultsTries ?? 25) {
  // Safeway can take the tab somewhere else while its page builds (to its home page, say): then it's opened once more.
  // Reads only, so opening again changes nothing on Safeway. Sent to its home page or its sign-in page both times is
  // signed out (Nov 23: with the session over, Safeway sends its cart address to its home page every time, and that
  // page shows the name it remembers and no Sign In; 26.11.23.2 watched it for products, opened it again, and said
  // "didn't load").
  // Signed in with Pickup not chosen sends every page home too (Nov 23: after signing in again Safeway had forgotten
  // Pickup, and the helper said signed out while Sam was signed in): Safeway's own session note says which (`noPickup`).
  // Signed in with Pickup not chosen, the helper switches Safeway to Pickup at the household's store once (Sam, Nov 23:
  // "i want this process to be automated"), then opens the page again; still sent away, it's said as before.
  // Dec 2 (Sam: "do i still have to manually select pickup? I also see pages loading multiple times"): sent away with
  // Safeway's note saying a signed-in customer with Pickup not chosen, the switch is made at once, without opening the
  // page a second time first (the second try only ever landed in the same place); and while the job may still sign in
  // through Google (`page.deferPickup`), a page sent away without that note isn't switched yet: signed out, a switch
  // before signing in was undone by it, and the job runs once more after Google, where the switch is made.
  // Once per job (review, Dec 2): a switch made before Google signs in counts for the job's run after it too.
  let switched = pickedThisJob, pickup = "", afterSwitch = false;
  const trySwitch = async () => { switched = pickedThisJob = true; const p = await choosePickup(tabId, page); if (p.ok) return true; pickup = p.why; return false; };
  for (let i = 0; i < 2; i++) {
    step(page.onlyInCart ? "cart" : "search");
    // Safeway may land the tab on the page asked for itself after the switch: read there, not loaded again.
    if (!(afterSwitch && (await onUrl(tabId, url)))) await go(tabId, url);
    afterSwitch = false;
    step("wait");
    const gaveUp = {};
    // Already sent to Safeway's home or sign-in page by the time the load finished (Nov 24: its cart redirects before
    // any watch can start, and the watch then sat out its whole limit, about 20 s each time): away, without watching.
    const landed = await landedAway(tabId, url);
    const r = landed ? null : await waitForProducts(tabId, url, page, settings, tries, gaveUp);
    const away = landed || (r ? r.away === true : await sentAway(tabId, url));
    if (away) {
      const s = r && "session" in r ? r.session : await onPage(tabId, "session", null, page);
      // Why the switch didn't take, kept in the job's record (Nov 25: it gave up in 0.2 s and nothing said why).
      const gone = () => ({ ...(r ?? { cartCount: null, tiles: {}, noResults: false, loading: false }), products: [], signedIn: false, away: true, ...(noPickup(s, page) && { noPickup: true }), ...(pickup && { pickup }) });
      // `pickupNow`: Safeway's sign-in page has just sent the tab home, so it's signed in (runOne).
      const now = !switched && Boolean(page.store) && (noPickup(s, page) || page.pickupNow === true);
      // Google may still sign in, and nothing says signed in: that's tried first (its sign-in page tells signed in from
      // signed out), and the job then runs once more, which is this page's second try.
      if (page.deferPickup && page.store && !switched && !now) return gone();
      if (i === 0 && !now) continue;
      // Sent away twice with the household's store known: Pickup is tried first, whatever Safeway's note says (Nov 24:
      // signed in with Pickup forgotten, the note didn't say "customer", and the helper said signed out). Signed out
      // for real, the cart still sends the tab away after it, and that's said as before. A switch that pressed nothing
      // leaves Safeway as it was, so the page isn't opened again for it.
      if (!switched && page.store && (await trySwitch())) { i = -1; afterSwitch = true; continue; }
      return gone();
    }
    if (!r && gaveUp.last && !(await movedOff(tabId, url))) {
      // Signed in with Pickup not chosen, on the page asked for (Dec 1, a new Dev Safeway account: its cart page stayed
      // put, showed no Sign In, no products and no "cart is empty", three times, "didn't load", and Simmer kept saying
      // signed out). Safeway's session note says so: Pickup is tried as when Safeway sends the page home, then the page
      // opened again; not taken, it's Pickup not chosen, said as such.
      const s = gaveUp.last.session;
      if (noPickup(s, page)) {
        if (!switched && page.store && (await trySwitch())) { i = -1; afterSwitch = true; continue; }
        return { ...gaveUp.last, products: [], signedIn: false, away: true, noPickup: true, ...(pickup && { pickup }) };
      }
      // Looked signed in: no Sign In, the note says a signed-in customer, and no Session Expired box showing (review).
      const expired = Boolean(page.addProblem?.signedOut) && new RegExp(page.addProblem.signedOut, "i").test(gaveUp.seen?.box ?? "");
      lastSeen = { why: seenWords(gaveUp), in: gaveUp.last.signedIn === true && Boolean(page.session) && same(s?.user, page.session.customer) && !expired };
      return null;
    }
    if (r || !(await movedOff(tabId, url))) return r;
  }
  return null;
}
/**
 * What a page that never settled showed, for the job's record (Dec 1): where it was, whether it looked signed in
 * (no Sign In, and Safeway's note says a signed-in customer), the note's choice, and the start of its box and words.
 */
let lastSeen = null;
/** A Pickup switch tried this job (open(), Dec 2). */
let pickedThisJob = false;
function seenWords({ last, seen }) {
  const s = last?.session;
  const q = (v) => JSON.stringify(String(v ?? ""));
  const rows = Array.isArray(seen?.rows) && seen.rows.length ? `; rows ${seen.rows.map(String).join(" | ")}` : "";
  return `${seen?.path ?? "?"}; ${last?.signedIn ? "no sign-in button" : "sign-in button"}; note ${s ? `${q(s.user)}/${q(s.mode)}` : "none"}; title ${q(seen?.title)}; box ${q(seen?.box)}; words ${q(seen?.text)}; links ${Number(seen?.links) || 0}${rows}`.slice(0, 590);
}

/**
 * Switches Safeway to Pickup at the household's store (page.js "choosePickup"; docs/CHECKOUT.md), on whatever Safeway
 * page the tab is on: { ok } when Select was pressed, else { ok: false, why }. One try; a page reload after Safeway's
 * Select ends the script, so the page is read again where the tab lands.
 */
async function choosePickup(tabId, page) {
  step("pickup");
  // Safeway's home page carries the box's button (the cart and checkout pages are another app and may not).
  let at = (await chrome.tabs.get(tabId).catch(() => null))?.url ?? "";
  if (!at.startsWith(`${page.site}/`) || new URL(at).pathname !== "/") { await go(tabId, `${page.site}/`); at = `${page.site}/`; }
  // Just sent home, the home page may still be loading (Nov 25): looked at once it has.
  await loaded(tabId);
  const r = await onPage(tabId, "choosePickup", { store: page.store }, page);
  // Nothing pressed (no box, store not listed, already Selected…): no switch.
  if (r && r.done === false) return { ok: false, why: String(r.why ?? "").slice(0, 40) };
  // Select was pressed, or the page reloaded under it: the page is opened again, and Safeway's answer there decides
  // (the note isn't always written for a choice made this way, Nov 24).
  await loaded(tabId);
  return { ok: true };
}
/** Waits until the tab has finished loading (Chrome's own event; at most 10 s). */
function loaded(tabId) {
  return new Promise((resolve) => {
    let t = null, finished = false;
    const done = () => { if (finished) return; finished = true; chrome.tabs.onUpdated.removeListener(on); chrome.tabs.onRemoved?.removeListener(gone); clearTimeout(t); resolve(); };
    const on = (id, info) => { if (id === tabId && info.status === "complete") done(); };
    const gone = (id) => { if (id === tabId) done(); };
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.onRemoved?.addListener(gone);
    t = setTimeout(done, 10_000);
    chrome.tabs.get(tabId).then((tab) => { if (!tab || tab.status === "complete") done(); }, done);
  });
}

/** Whether the tab, its load finished, is on Safeway's home or sign-in page instead of `url`. */
async function landedAway(tabId, url) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url || tab.status !== "complete") return false;
  const [a, b] = [new URL(tab.url), new URL(url)];
  return a.origin === b.origin && a.pathname !== b.pathname && AWAY.includes(a.pathname);
}

/** Whether the tab has finished loading `url` (by its address without the part after #). */
async function onUrl(tabId, url) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return Boolean(tab?.url) && tab.status === "complete" && !(await movedOff(tabId, url));
}
/** Whether the tab is now on another page than `url` (by its address without the part after #). */
async function movedOff(tabId, url) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url) return false;
  const [a, b] = [new URL(tab.url), new URL(url)];
  return a.origin + a.pathname + a.search !== b.origin + b.pathname + b.search;
}
/**
 * Safeway's session note (page.js `session()`, `PAGE.session`) says signed in, with Pickup not chosen: a signed-in
 * customer whose choice isn't pickup. Missing, unreadable, or any other user: not this (judged as before, signed out).
 */
const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const noPickup = (s, page) => Boolean(s && page.session) && same(s.user, page.session.customer) && !same(s.mode, page.session.pickup);
/** The note says Safeway is set to something other than pickup (delivery): a choice written there that isn't pickup. */
const onDelivery = (s, page) => Boolean(s && page.session && s.mode) && !same(s.mode, page.session.pickup);
/**
 * Safeway's checkout page set for delivery, read from its words when the note doesn't say (Nov 23): no pickup anywhere
 * on it, and delivery named. Reads only.
 */
const deliveryPage = (text) => !/\bpick\s*-?up\b/i.test(text ?? "") && /\bdeliver(?:y|ed|ing)?\b/i.test(text ?? "");
/** Safeway's home page and its sign-in page: where it sends a page it won't show signed out. */
const AWAY = ["/", "/home.html", new URL(SIGN_IN).pathname];
/** Whether the tab is now on Safeway's home page or its sign-in page instead of `url`. */
async function sentAway(tabId, url) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url?.startsWith(`${SAFEWAY}/`)) return false;
  const at = new URL(tab.url).pathname;
  return at !== new URL(url).pathname && AWAY.includes(at);
}
/**
 * Watches the page for its products (Nov 19: it read the page again every 800 ms), up to `tries` × `resultsWait`. On the
 * cart page only what's in the cart counts: an empty cart lists past purchases, each with Add, under "Your shopping cart
 * is empty" (Nov 16: 40 of them kept Simmer's copy of a cart Safeway no longer had). `held`: it said "none" for the
 * whole hold, so it means it (the cart page's "cart is empty" counts on this).
 *
 * What's answered is the page as the watch read it when it decided (Nov 23): its products, "none" held, or Sign In held
 * (signed out). A page that never got there (it never finished building, or kept changing pages) is null, "didn't load",
 * never an empty search, an empty cart or a sign-out read in passing.
 */
async function waitForProducts(tabId, url, page, settings, tries = settings.resultsTries ?? 25, gaveUp = null) {
  // The cart page watched 10 s at least (Nov 19, review: placing's cart read could give up early and stop "cart changed").
  const ms = Math.max(tries * (settings.resultsWait ?? 800), page.onlyInCart ? 10_000 : 0);
  const outHold = settings.signedOutHold ?? 8000;
  const watch = () => onPage(tabId, "waitFor", { until: "products", onlyInCart: Boolean(page.onlyInCart), hold: settings.noResultsHold ?? 4000, outHold, path: new URL(url).pathname, away: AWAY, ms: Math.max(ms, outHold + 2000) }, page);
  // No answer: the page moved on under the watch (Nov 19, review), so it's watched once more on the page it moved to.
  const w = (await watch()) ?? (await watch());
  // What a watch that gave up last saw (page.js `last`, `seen`), for open() to judge and report (Dec 1).
  if (gaveUp && w?.last) { gaveUp.last = w.last; gaveUp.seen = w.seen; }
  if (!w?.page) return null;
  // On Safeway's home page or sign-in page instead: none of its products are the page's (open() judges it).
  if (w.away) return { ...w.page, products: [], away: true };
  return w.held ? { ...w.page, held: true } : w.page;
}
const searchUrl = (query, page) => `${page.site}${page.searchPath}${encodeURIComponent(query)}`;
const search = (tabId, query, page, settings) => open(tabId, searchUrl(query, page), page, settings);
const sameWords = (a, b) => String(a ?? "").replace(/\s+/g, " ").trim().toLowerCase() === String(b ?? "").replace(/\s+/g, " ").trim().toLowerCase();
// not-checkout:start (searching: never used by checkout; changes here need no test run, docs/CHECKOUT.md)
/**
 * A search as it is: read where it stands when the tab is already showing that search (an Add from Find, right after
 * Find's search; no reload, Oct 31), else opened.
 */
async function searchHere(tabId, query, page, settings) {
  step("search");
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const want = new URL(searchUrl(query, page));
  const at = tab?.url ? new URL(tab.url) : null;
  const key = [...want.searchParams.keys()][0] ?? "q";
  if (!at || at.origin !== want.origin || at.pathname !== want.pathname || !sameWords(at.searchParams.get(key), query)) return search(tabId, query, page, settings);
  const r = await waitForProducts(tabId, want.href, page, settings, 3);
  return r && r.products.length ? r : search(tabId, query, page, settings);
}
// not-checkout:end
/** Safeway's cart page, read with the page details for it (Simmer's `cartItems`, over the search page's). Placing reads
 * the cart with it, so it counts for checkout. */
const cartPage = (page) => ({ ...page, ...(page.cartItems ?? {}), noResults: page.emptyCart || page.noResults, onlyInCart: true });
const openCart = (tabId, page, settings) => open(tabId, `${page.site}${page.cartPath}`, cartPage(page), settings, settings.cartTries ?? 8);
/** The cart page as it is: read where it stands when the tab is already showing it (no reload), else opened. */
async function cartHere(tabId, page, settings) {
  step("cart");
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url || new URL(tab.url).pathname !== page.cartPath) return openCart(tabId, page, settings);
  // Watched where it stands, without a reload, long enough that an empty cart is Safeway saying so (not a page still building).
  const r = await waitForProducts(tabId, tab.url, cartPage(page), settings, settings.cartTries ?? 8);
  return r && (r.products.some((p) => p.inCart) || r.held) ? r : openCart(tabId, page, settings);
}

// not-checkout:start (the Purchases page, read after an empty cart: never used by checkout)
/**
 * Safeway's Purchases page, Online tab (1.3): opened, the tab pressed once if another is showing, then watched until an
 * order with a date is listed, or "no orders" has held for a few seconds (as with "no results", it may show for a
 * moment while the page builds). Answers what page.js read, or null when it never loaded.
 */
async function readOrders(tabId, page, settings) {
  step("orders");
  await go(tabId, `${page.site}${page.orders.path}`);
  return onPage(tabId, "orders", { wait: 15 * (settings.resultsWait ?? 800), hold: settings.noResultsHold ?? 4000 }, page);
}

// not-checkout:end

// not-checkout:start (a product's details for Simmer's details sheet: never used by checkout)
/**
 * A product's details (Dec 1, Sam: "let's not open full details until the user taps a button"; Safeway's bot check
 * turns Simmer's server away, so the helper reads them). Safeway's product page is fetched from inside the Safeway tab,
 * as that tab's own page would (same site, its cookies), without moving the tab or pressing anything; only the page's
 * product data and its summary for search engines go back, and Simmer reads them (src/lib/product.ts).
 */
async function readProduct(tabId, page, args) {
  const id = String(args?.productId ?? "");
  if (!/^\d{4,15}$/.test(id) || !page?.site || !page.productPath) return { ok: false, error: "failed" };
  step("product");
  // A Safeway tab just opened for this has no address for a moment (review, Dec 1): watched for it, up to 10 s.
  const site = new URL(page.site).origin;
  let here = "";
  for (let i = 0; i < 40 && here !== site; i++) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    try { here = new URL(tab?.url ?? "").origin; } catch { here = ""; }
    if (here !== site) await sleep(250);
  }
  if (here !== site) return { ok: false, error: "not-loaded", why: "the Safeway tab isn't on Safeway" };
  const path = page.productPath.replace("{id}", id);
  const run = chrome.scripting.executeScript({
    target: { tabId },
    func: async (address) => {
      try {
        const r = await fetch(address, { credentials: "include", signal: AbortSignal.timeout(12000) });
        if (!r.ok) return { why: `answered ${r.status}` };
        const html = await r.text();
        let t = "";
        for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) { try { t += JSON.parse(m[1]); } catch { /* left out */ } }
        const key = '"initialPdpResponse":', at = t.indexOf(key);
        let pdp = "";
        if (at >= 0) {
          let depth = 0, inString = false;
          for (let i = at + key.length; i < t.length; i++) {
            const c = t[i];
            if (inString) { if (c === "\\") i++; else if (c === '"') inString = false; continue; }
            if (c === '"') inString = true;
            else if (c === "{" || c === "[") depth++;
            else if (c === "}" || c === "]") { if (--depth === 0) { pdp = t.slice(at + key.length, i + 1); break; } }
          }
        }
        const summary = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => /"@type"\s*:\s*"Product"/.test(s)) ?? "";
        return { pdp: pdp.slice(0, 300000), summary: summary.slice(0, 20000) };
      } catch (e) { return { why: String(e?.name || e).slice(0, 60) }; }
    },
    args: [path],
  }).then(([r]) => r?.result ?? null, () => null);
  const r = await Promise.race([run, sleep(15000).then(() => null)]);
  if (!r) return { ok: false, error: "not-loaded", why: "no answer from the page" };
  if (!r.pdp && !r.summary) return { ok: false, error: "not-loaded", why: r.why || "no product on the page" };
  return { ok: true, result: { pdp: r.pdp, summary: r.summary } };
}
// not-checkout:end

/**
 * Does one job. Answers { ok: true, result } or { ok: false, error } with an error word Simmer turns into plain words
 * ("signed-out", "not-found", "not-loaded", "failed").
 */
export async function runJob(job, windowId) {
  stepJob = typeof job.id === "string" ? job.id : null;
  lastStep = "";
  lastSeen = null;
  pickedThisJob = false;
  try { return await runOne(job, windowId); } finally { stepJob = null; }
}
async function runOne(job, windowId) {
  if (!job.page?.site) return { ok: false, error: "failed" };
  const tabId = await safewayTab(windowId);
  // Reads only; never moves the tab, except a tab just opened blank, which goes to Safeway's home page first.
  if (job.kind === "product") {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t?.url?.startsWith(`${SAFEWAY}/`) && !t?.pendingUrl?.startsWith(`${SAFEWAY}/`)) await go(tabId, `${SAFEWAY}/`);
    return readProduct(tabId, job.page, job.args);
  }
  // Signed out (Sam, Nov 17: "why does the app not open the page?"): the Safeway tab waits on Safeway's sign-in page for
  // him, and jobs leave it alone there, so nothing reloads it while he types. Signing in takes Safeway off that page,
  // and the jobs carry on. It only opens the page; it never types or presses anything on it.
  // A sign-out can be wrong (Nov 23: a read said signed out, the helper parked the tab here, Safeway itself sent the tab
  // on to its home page, signed in, and a job in between said signed out without looking). So the first search, cart
  // read or Add after the helper parks the tab looks at Safeway once more, on its own page, as it always does, unless
  // Sam is typing on the sign-in page. Signed out again, the tab goes back here and stays until he signs in.
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const looks = job.kind === "search" || job.kind === "cart" || job.kind === "setQty";
  const parked = await store.get("parked", "");
  let again = false;
  if (tab?.url?.startsWith(SIGN_IN)) {
    again = looks && parked === "fresh" && !(await typing(tabId));
    if (!again) return job.kind === "search" || job.kind === "cart" ? { ok: true, result: { products: [], signedIn: false, ...(job.kind === "cart" && { empty: false }) } } : { ok: false, error: "signed-out" };
    await store.set("parked", "looked");
  } else if (parked) await store.set("parked", "");
  // Signed out: signed in through Google once (Sam, Nov 24: "Yes build it"; docs/CHECKOUT.md), as the account Simmer
  // sent (`job.google`; none sent, none tried), then the job once more. Searches, cart reads and Adds only: never
  // checkout, never placing. While that's still to come, a Pickup switch waits for it (open(), Dec 2).
  const canGoogle = looks && typeof job.google === "string" && Boolean(job.google) && Boolean(job.page.google);
  let r = await doJob(job, tabId, canGoogle);
  // Signed in with Pickup not chosen isn't signed out: the tab stays where Safeway put it, for Sam to choose Pickup.
  const signedOut = (x) => x.error !== "no-pickup" && x.result?.noPickup !== true && (x.error === "signed-out" || x.result?.signedIn === false);
  let out = signedOut(r);
  let google = null;
  if (out && canGoogle) {
    google = await googleSignIn(tabId, job.page, job.google);
    // Signed in now, or Safeway's sign-in page sending the tab home, which is Safeway saying it's signed in (Nov 23–25):
    // the job once more, and a page sent away then is Pickup to switch, at once. A switch put off runs then; the record
    // still says what Google's step found.
    // Whatever made the job judge signed out (Dec 2, Sam's cold start on Dev: the cart page showed Sign In for the whole
    // hold, then Safeway's sign-in page signed him in by itself and sent the tab home; 26.12.2 ran the job again only
    // after a switch it had put off, so the job said signed out and the next cart read, two seconds later, signed in).
    const home = async () => { await loaded(tabId); const t = await chrome.tabs.get(tabId).catch(() => null); try { return t?.status === "complete" && t.url.startsWith(`${SAFEWAY}/`) && AWAY.slice(0, 2).includes(new URL(t.url).pathname); } catch { return false; } };
    if (google.ok || (google.why === "not the sign-in page" && (await home()))) { r = await doJob(job, tabId, false, true); out = signedOut(r); }
    // Sent home and still signed out after the job ran once more (Dec 7, Dev): home isn't always Safeway saying signed
    // in. Its own session note decides when there is one: a guest's (not "C") is signed out, so Google is tried once
    // more, and still nothing, the record says signed out (never "Choose Pickup"). A customer's note, or none (Robin's
    // In Store account, Nov 25, had none), is Pickup to choose, as before.
    if (out && !google.ok && google.why === "not the sign-in page") {
      const note = await onPage(tabId, "session", null, job.page);
      if (note && note.user !== "C") {
        const again = await googleSignIn(tabId, job.page, job.google);
        if (again.ok) { r = await doJob(job, tabId, false, true); out = signedOut(r); }
        google = again.why === "not the sign-in page" ? { ...again, why: `sent home signed out (${note.user || "no user"})` } : again;
      } else google = { ...google, service: `Safeway's note: ${note ? `${note.user || "-"}/${note.mode || "-"}` : "none"}` }; // for the record (Dec 7)
    }
  }
  if (out && looks) { await go(tabId, SIGN_IN); await store.set("parked", again ? "looked" : "fresh"); }
  // Why Google didn't sign in, for Simmer's record (the phone says "Signed out", as before).
  // What Safeway's sign-in service showed when the tab sat on it (Dec 2), kept beside it.
  if (google && out) return r.ok ? { ...r, result: { ...r.result, google: google.why || "still signed out", ...(google.service && { service: google.service }) } } : { ...r, why: `google: ${google.why || "still signed out"}${google.service ? `; ${google.service}` : ""}` };
  return r;
}

/**
 * Signs Sam in to Safeway through Google (Sam, Nov 24: "Yes build it"; docs/CHECKOUT.md), one try. On Safeway's sign-in
 * page, its one "Sign in with Google" (page.js "googleStart"); Safeway's page then takes this tab to its sign-in service
 * and on to Google (no window opens: Safeway sets the address). On Google, the one listed account whose address is
 * `email` (google.js); Google then sends the tab back to Safeway. Nothing is typed or kept. Google asking for anything
 * more, or no single account matching: { ok: false, why }, and the tab goes back to Safeway's sign-in page as before.
 * The tab sitting on Safeway's sign-in service (`G.service`) at the end of a wait (Dec 2, Sam's cold starts on Dev: after
 * the account press, in the background, past 30 s, read then as "Google asked for more"): that page is waited on
 * `G.serviceWait` more, and still there, { ok: false, why: "sign-in service didn't finish", service } with what it
 * shows (google.js servicePage, read only).
 * In front for Google (`G.forward`; Dec 3, Sam: "maybe thats a limitation of the albertsons page? ... if so foreground
 * the tab"): on Sam's background cold starts the tab never got back from Google and the sign-in service, and the job
 * right after went through in 6.5 s. So once the tab is on Google, before the account press, it's made the tab in front
 * of its window (its window too, only when the page still says it's hidden), and after the hop back, whatever came of
 * it, the tab that was in front is put back if the Safeway tab is still the one in front. Nowhere else.
 */
async function googleSignIn(tabId, page, email) {
  const G = page.google;
  const signIn = `${page.site}${G.signInPath}`;
  const at = (u, host) => { try { return new URL(u).host === host; } catch { return false; } };
  // Back on Safeway from the round trip: any Safeway page but its sign-in page and its sign-in service's return address.
  const home = (u) => at(u, new URL(page.site).host) && !new URL(u).pathname.startsWith(G.signInPath) && !new URL(u).pathname.startsWith(G.returnPath);
  step("signin");
  await go(tabId, signIn);
  let s = await inTab(tabId, safewayPage, ["googleStart", { ms: 15000 }, page], 25_000);
  // Not on the sign-in page and not sent home either (Dec 7, Prod: signed out, the tab read somewhere else, so the job
  // said "Choose Pickup" and the next tap signed in at once): the sign-in page once more. Sent home is Safeway saying
  // signed in, so that's left as it was; still elsewhere after the second try, it's signed out, with where it was.
  if (s && !s.pressed && s.why === "not the sign-in page" && !(await sentHome(tabId, page))) {
    await go(tabId, signIn);
    s = await inTab(tabId, safewayPage, ["googleStart", { ms: 15000 }, page], 25_000);
    if (s && !s.pressed && s.why === "not the sign-in page" && !(await sentHome(tabId, page))) return { ok: false, why: `sign-in page didn't show (${await pathOf(tabId)})` };
  }
  // No answer can be the page leaving under the script (Safeway sends a signed-in tab home): judged by where it lands.
  if (s && !s.pressed) return { ok: false, why: s.why ?? "no Google button" };
  let url = await hop(tabId, G, (u) => at(u, G.host) || home(u));
  if (!url) return (await stalled(tabId, G)) ?? { ok: false, why: "Google didn't open" };
  if (!at(url, G.host)) return { ok: true, why: "" };
  step("google");
  const back = G.forward ? await forward(tabId) : null;
  try {
    const c = await inTab(tabId, googlePage, ["choose", { email, ms: 10000, G }], 25_000);
    if (!c?.pressed) return { ok: false, why: c?.why ?? "Google's page didn't load" };
    url = await hop(tabId, G, home);
    if (url) return { ok: true, why: "" };
    const held = await stalled(tabId, G);
    if (held) return held;
    const w = await inTab(tabId, googlePage, ["why", { G }], 10_000);
    return { ok: false, why: w?.why || "Google asked for more" };
  } finally { if (back) await behind(tabId, back); }
}
/** The tab on Safeway's home page, loaded: where Safeway sends a signed-in tab that asked for its sign-in page (Nov 23). */
async function sentHome(tabId, page) {
  await loaded(tabId);
  const t = await chrome.tabs.get(tabId).catch(() => null);
  try { const u = new URL(t?.url ?? ""); return t?.status === "complete" && u.host === new URL(page.site).host && AWAY.slice(0, 2).includes(u.pathname); } catch { return false; }
}
/** Where the tab is, as its path only (for the record: no addresses or query words). */
async function pathOf(tabId) {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  try { const u = new URL(t?.url ?? ""); return u.pathname.slice(0, 30); } catch { return "unknown"; }
}
/**
 * Brings the Safeway tab to the front of its window for signing in (googleSignIn); its window too, only when the page
 * still says it's hidden once the switch has reached it (the window minimized or covered; up to 1 s for the page to
 * hear of it, review Dec 3). What to put back (`was`: the tab that was in front, none when the Safeway tab already was;
 * `win`: the window focused, the Chrome window that had the focus and whether it was minimized), or null when the tab is gone.
 */
async function forward(tabId) {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (!t) return null;
  let was = null, win = null;
  if (!t.active) {
    const [front] = await chrome.tabs.query({ active: true, windowId: t.windowId }).catch(() => []);
    was = front && front.id !== tabId ? front.id : null;
    await Promise.resolve(chrome.tabs.update(tabId, { active: true })).catch(() => {});
  }
  const shown = await inTab(tabId, () => (document.visibilityState === "visible" ? "visible" : new Promise((done) => {
    const seen = () => { if (document.visibilityState === "visible") { clearTimeout(late); document.removeEventListener("visibilitychange", seen); done("visible"); } };
    const late = setTimeout(() => { document.removeEventListener("visibilitychange", seen); done(document.visibilityState); }, 1000);
    document.addEventListener("visibilitychange", seen);
  })), [], 5000);
  if (shown === "hidden") {
    const [last, mine] = await Promise.all([chrome.windows.getLastFocused().catch(() => null), chrome.windows.get(t.windowId).catch(() => null)]);
    win = { id: t.windowId, before: last?.focused && last.id !== t.windowId ? last.id : null, minimized: mine?.state === "minimized" };
    await Promise.resolve(chrome.windows.update(t.windowId, { focused: true })).catch(() => {});
  }
  step("forward");
  return { was, win };
}
/**
 * After signing in: the tab that was in front put back, only while the Safeway tab is still the one in front; a window
 * focused for it minimized again, or the Chrome window that had the focus given it back, only while it still has the
 * focus (review, Dec 3). Another app that had the focus isn't Chrome's to give back.
 */
async function behind(tabId, { was, win }) {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (was != null && t?.active) await Promise.resolve(chrome.tabs.update(was, { active: true })).catch(() => {});
  if (!win) return;
  const mine = await chrome.windows.get(win.id).catch(() => null);
  if (!mine?.focused) return;
  if (win.minimized) await Promise.resolve(chrome.windows.update(win.id, { state: "minimized" })).catch(() => {});
  else if (win.before != null) await Promise.resolve(chrome.windows.update(win.before, { focused: true })).catch(() => {});
}
/**
 * Waits 30 s for the tab to land where `ok` accepts; landing on Safeway's sign-in service on the way (it runs its own
 * script before sending the tab on), `G.serviceWait` longer than that. The address landed on, or null.
 */
async function hop(tabId, G, ok) {
  const service = (u) => serviceAt(G, u);
  const t0 = Date.now();
  const url = await arrive(tabId, (u) => ok(u) || service(u), 30_000);
  if (!url || !service(url) || ok(url)) return url;
  step("service");
  // In pieces of 20 s at most, each starting with a look at the tab: Chrome stops a helper that has asked it nothing for
  // about 30 s, and a page sitting still tells it nothing (review, Dec 2).
  const end = t0 + 30_000 + (Number(G.serviceWait) || 30_000);
  for (let left = end - Date.now(); left > 0; left = end - Date.now()) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return null;
    const got = await arrive(tabId, ok, Math.min(20_000, left));
    if (got) return got;
  }
  return null;
}
/** The tab still on Safeway's sign-in service: why, with what the page shows (read only); else null. */
async function stalled(tabId, G) {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (!serviceAt(G, t?.url)) return null;
  const r = await inTab(tabId, servicePage, ["read", { G }], 10_000);
  return { ok: false, why: "sign-in service didn't finish", service: serviceSeen(r?.seen) };
}
/** Whether `u` is on Safeway's sign-in service (`G.service`: its hosts, Dec 3). */
function serviceAt(G, u) { try { return [].concat(G.service ?? []).includes(new URL(u).host); } catch { return false; } }
/** What Safeway's sign-in service showed, in one line for the job's record. */
function serviceSeen(s) {
  if (!s || typeof s !== "object") return "no answer from the page";
  const list = (a) => (Array.isArray(a) && a.length ? a.join(" | ") : "-");
  return `title "${s.title}"; path ${s.path}; tab ${s.shown}${s.focus ? ", focused" : ""}; heads ${list(s.heads)}; buttons ${list(s.buttons)}; fields ${s.fields}${s.password ? ", password" : ""}; words "${s.words}"`.slice(0, 400);
}
/** Runs `func` in the tab with `args`, never longer than `limit`; no answer is null. */
async function inTab(tabId, func, args, limit) {
  let t;
  const late = new Promise((done) => { t = setTimeout(() => done(null), limit); });
  try {
    const run = chrome.scripting.executeScript({ target: { tabId }, func, args }).then(([r]) => r?.result ?? null, () => null);
    return await Promise.race([run, late]);
  } finally { clearTimeout(t); }
}
/** Single bounded wait for a tab update matching `match`, also ending cleanly if the tab closes. */
function waitTabOnce(tabId, match, ms) {
  return new Promise((resolve) => {
    let t = null, finished = false;
    const done = (v) => {
      if (finished) return;
      finished = true;
      chrome.tabs.onUpdated.removeListener(on);
      chrome.tabs.onRemoved?.removeListener(gone);
      clearTimeout(t);
      resolve(v);
    };
    const on = (id, info, tab) => { if (id === tabId && match(tab)) done({ url: tab.url }); };
    const gone = (id) => { if (id === tabId) done({ gone: true }); };
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.onRemoved?.addListener(gone);
    t = setTimeout(() => done(null), ms);
    chrome.tabs.get(tabId).then((tab) => {
      if (!tab) done({ gone: true });
      else if (match(tab)) done({ url: tab.url });
    }, () => done({ gone: true }));
  });
}
/** Waits in MV3-safe `SLICE_MS` slices until `match(tab)` succeeds, the tab closes, or `ms` elapses. */
async function waitTab(tabId, match, ms) {
  const end = Date.now() + ms;
  for (let left = end - Date.now(); left > 0; left = end - Date.now()) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return null;
    if (match(t)) return t.url;
    const r = await waitTabOnce(tabId, match, Math.min(SLICE_MS, left));
    if (r?.url) return r.url;
    if (r?.gone) return null;
  }
  return null;
}
/** Waits for the tab to finish loading an address `ok` accepts (Chrome's events, `ms` at most): that address, or null. */
function arrive(tabId, ok, ms) {
  return waitTab(tabId, (tab) => Boolean(tab?.url) && tab.status === "complete" && ok(tab.url), ms);
}

/** Whether Sam is typing on the page: a field has the focus in the window he's using. Reads only. */
async function typing(tabId) {
  let t;
  const late = new Promise((done) => { t = setTimeout(() => done(true), 10_000); }); // no answer: left alone, as if typing
  try {
    const run = chrome.scripting.executeScript({ target: { tabId }, func: () => document.hasFocus() && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") })
      .then(([r]) => r?.result === true, () => false);
    return await Promise.race([run, late]);
  } finally { clearTimeout(t); }
}

/** "Didn't load", with what the page showed when it never settled (Dec 1), and whether it looked signed in. */
const notLoaded = () => ({ ok: false, error: "not-loaded", ...(lastSeen && { why: lastSeen.why, ...(lastSeen.in && { looked: "in" }) }) });
async function doJob(job, tabId, deferPickup = false, pickupNow = false) {
  const { settings = {}, args = {} } = job;
  // The household's pickup store (Simmer sends the one checkout learned), for switching Safeway to Pickup there. Placing
  // never switches (docs/CHECKOUT.md), so its page has no store. `deferPickup`: Google may still sign in; `pickupNow`:
  // Safeway's sign-in page sent the tab home, so it's signed in (runOne).
  const page = job.kind === "checkoutPlace" ? job.page : { ...job.page, store: typeof job.store === "string" ? job.store : "", ...(deferPickup && { deferPickup: true }), ...(pickupNow && { pickupNow: true }) };
  if (job.kind === "search") {
    const r = await search(tabId, args.query, page, settings);
    if (!r) return notLoaded();
    return { ok: true, result: { products: r.products, signedIn: r.signedIn, noResults: r.noResults, ...(r.noPickup && { noPickup: true }), ...(r.pickup && { pickup: r.pickup }) } };
  }
  if (job.kind === "cart") {
    const r = await cartHere(tabId, page, settings);
    if (!r) return notLoaded();
    const empty = Boolean(r.held && r.noResults && !r.products.some((p) => p.inCart));
    // An empty cart may mean the order went through: Safeway's Purchases page (Online) says, and Simmer decides (1.3).
    // Only asked for when Simmer's copy of the cart has something in it (`args.orders`).
    const orders = empty && args.orders === true && r.signedIn !== false && page.orders?.path ? await readOrders(tabId, page, settings) : null;
    // Back to the cart page, which is what the Safeway tab shows beside Simmer's Lists.
    if (orders) await go(tabId, `${page.site}${page.cartPath}`);
    return { ok: true, result: { products: r.products, signedIn: r.signedIn, empty, ...(orders && { orders }), ...(r.noPickup && { noPickup: true }), ...(r.pickup && { pickup: r.pickup }) } };
  }
  if (job.kind === "setQty") {
    // Where the product can be changed: Safeway's cart page first when asked (from Cart, where it's listed), then
    // searches for it: Simmer's words, other words, its name (unless Safeway shortened it).
    const tries = [];
    if (args.on === "cart") tries.push({ cart: true });
    for (const q of [args.query, args.alt, /\.{3}|…/.test(args.name ?? "") ? "" : args.name]) if (q && !tries.some((t) => t.q === q)) tries.push({ q });
    let loaded = false, done = null;
    for (const t of tries) {
      const p = t.cart ? cartPage(page) : page;
      // On the cart page, or that search, already: change it where it stands (no reload).
      const r = t.cart ? await cartHere(tabId, page, settings) : await searchHere(tabId, t.q, page, settings);
      if (!r) continue;
      loaded = true;
      if (r.noPickup) return { ok: false, error: "no-pickup" };
      if (r.signedIn === false) return { ok: false, error: "signed-out" };
      // On the page: read, or a tile whose buttons Safeway builds once it's scrolled to (page.js scrolls to it).
      if (!r.products.some((x) => x.id === args.productId) && !(args.productId in (r.tiles ?? {}))) continue;
      step("add");
      let x = await onPage(tabId, "setQty", { id: args.productId, qty: args.qty, wait: settings.stepWait ?? 10_000 }, p);
      if (!x || (!x.ok && x.why === "not-found")) continue;
      // Safeway said its session expired instead of taking the Add (Nov 23): signed out, said so, nothing pressed again.
      if (!x.ok && x.why === "signed-out") return { ok: false, error: "signed-out" };
      // The count may not have caught up on screen (Oct 31: + took on Safeway, the page still read 1): read the cart
      // once more, fresh, before saying it didn't take. Never press again from a search page after a press here.
      if (t.cart && !x.ok) {
        const again = (await openCart(tabId, page, settings))?.products.find((y) => y.id === args.productId);
        x = { ...x, qty: again?.inCart ? again.qty || 1 : 0, ok: (again?.inCart ? again.qty || 1 : 0) === args.qty };
      }
      // On a search page: watch it a moment more where it stands (no reload, no second press) before saying it didn't take.
      if (!t.cart && !x.ok) {
        await onPage(tabId, "waitFor", { until: "qty", id: args.productId, qty: args.qty, ms: 2000 }, p);
        const again = (await onPage(tabId, "read", null, page))?.products.find((y) => y.id === args.productId);
        if (again) { const n = again.inCart ? again.qty || 1 : 0; x = { ...x, qty: n, ok: n === args.qty }; }
      }
      done = x;
      break;
    }
    if (!done) return { ok: false, error: loaded ? "not-found" : "not-loaded" };
    // Why it didn't take, when it didn't (Nov 23: the phone heard only 0): Safeway's own words when it said something.
    const why = !done.ok && done.why ? { why: String(done.why), ...(done.said && { said: String(done.said).slice(0, 200) }) } : {};
    return { ok: true, result: { ok: done.ok, qty: done.qty, name: done.name, price: done.price, image: done.image, ...why } };
  }
  if (job.kind === "checkoutLook") return { ok: true, result: await checkoutLook(tabId, page) };
  // Getting ready (Nov 14): first the free times to pick from (`list`), then the one picked (`windowId`).
  if (job.kind === "checkoutPrepare") {
    const id = typeof args.windowId === "string" ? args.windowId : "";
    const day = typeof args.day === "string" ? args.day : "";
    const own = typeof args.bagsOwn === "boolean" ? args.bagsOwn : null;
    return { ok: true, result: id ? await checkoutReady(tabId, page, id, null, own) : await checkoutReady(tabId, page, null, { day }) };
  }
  // Placing an approved order (phase 3, Nov 14): run once, never again (Simmer never hands this job out twice).
  if (job.kind === "checkoutPlace") {
    const id = typeof args.windowId === "string" ? args.windowId : "";
    if (!id || !args.expect) return { ok: true, result: { stopped: "no window", pressed: false } };
    // The deadline held to the earlier of the approval's own and the time Simmer said was left at hand-off, counted on
    // this computer's clock from when the job arrived (Nov 19: the Mac's clock alone could run behind).
    const left = Number(args.expect.left), got = Number(job.got) || Date.now();
    const deadline = Number.isFinite(left) ? Math.min(Number(args.expect.deadline) || 0, got + left) : Number(args.expect.deadline) || 0;
    return { ok: true, result: await placeOrder(tabId, page, settings, id, { ...args.expect, deadline }, job.id) };
  }
  if (job.kind === "checkoutDry") {
    const id = typeof job.args?.windowId === "string" ? job.args.windowId : "";
    const own = typeof job.args?.bagsOwn === "boolean" ? job.args.bagsOwn : null;
    return { ok: true, result: id ? await checkoutReady(tabId, page, id, null, own) : { stopped: "no window", chosen: null, final: null } };
  }
  if (job.kind === "sample" || job.kind === "snapshot") {
    const onCart = args.on === "cart";
    if (onCart) await openCart(tabId, page, settings); else await search(tabId, args.query, page, settings);
    const text = await onPage(tabId, job.kind, { id: args.productId }, onCart ? cartPage(page) : page);
    return { ok: true, result: { text: text || "" } };
  }
  return { ok: false, error: "failed" };
}

/**
 * Getting ready on Safeway, and test runs (Nov 13, docs/CHECKOUT.md): the cart page's Checkout, the suggestions page's
 * Continue, Order info's Continue when it's there, then a pickup window, and the final page read. With no window named
 * (the listing, `list`) it reads each day's free times and chooses none; with one named (getting ready with the time
 * picked, and test runs) it takes exactly that window or stops. Each step waits for what it needs to see, never a pause. It presses nothing else: there is no code here that presses
 * Place Order, and the final page is only read. Simmer checks what it read (src/lib/checkout.ts).
 */
async function checkoutReady(tabId, page, windowId, list = null, bagsOwn = null, onCart = false) {
  const checkoutPath = page.cartPath.replace(/cart$/, "checkout");
  const stop = (stopped) => ({ stopped, chosen: null, final: null });
  // Each step waits for what it needs to see on Safeway's page (Sam, Nov 14: no guessed pauses), with one limit each.
  const until = (what, extra = {}, ms = 15000) => onPage(tabId, "waitFor", { until: what, ms, ...extra }, page);
  const look = () => onPage(tabId, "look", null, page);
  const shows = { [page.cartPath]: "cart", [`${page.cartPath}/dnf`]: "suggestions", [checkoutPath]: "checkout" };
  const settle = async (url) => { const w = shows[new URL(url).pathname]; if (w) await until(w); return look(); };
  // Already on Safeway's checkout page (the last step left it there): reload it where it is, fresh, and carry on,
  // instead of starting over from the cart (Sam, Nov 16: "like it got impatient and started over"). Placing reads the
  // cart page first on purpose (`onCart`), and continues directly from that loaded cart tab without reloading `/erums/cart`.
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const onCheckout = Boolean(tab?.url) && tab.url.startsWith(`${page.site}/`) && new URL(tab.url).pathname === checkoutPath;
  const alreadyOnCart = onCart && Boolean(tab?.url) && tab.url.startsWith(`${page.site}/`) && new URL(tab.url).pathname === page.cartPath && tab.status === "complete";
  const start = onCheckout ? tab.url : `${page.site}${page.cartPath}`;
  step(onCheckout ? "checkout" : "cart");
  if (!alreadyOnCart) await go(tabId, start);
  step("wait");
  let here = await settle(start);
  // Read as Safeway was sending the tab elsewhere (Nov 23: home, signed in with Pickup not chosen): looked at once more
  // where it lands (Chrome's events, with a limit), reading only.
  if (!here) { await urlChange(tabId, start, 5000); here = await look(); }
  if (!here) return stop("page didn't load");
  if (/sign back in|sign in to continue/i.test(here.text)) return stop("signed out");
  // Simmer orders pickup only (docs/CHECKOUT.md). Safeway's session note, read before any press (Nov 23): signed in with
  // Pickup not chosen (Safeway sent the cart home), or set to delivery: stop, nothing pressed, and the mode is never
  // The checkout page's own words say delivery too, below. Getting ready and test runs switch Safeway to Pickup at the
  // household's store first, once (Sam, Nov 23: "i want this process to be automated"), and start again from the cart;
  // placing never switches (its page carries no store), so placing stops here as before.
  // Dec 2 (Sam: "do i still have to manually select pickup?"): the cart page that stays put with no Checkout while the
  // note says a signed-in customer with Pickup not chosen (Dec 1, a new Dev account) is switched too. Sent home without
  // that note isn't (review, Dec 2: signed out, that would be a guest's switch); a cart read before it signs in first.
  let sentHome = AWAY.includes(new URL(here.url).pathname) && new URL(here.url).pathname !== new URL(start).pathname;
  const stuck = new URL(here.url).pathname === page.cartPath && noPickup(here.session, page) && !(here.buttons ?? []).some((b) => /check\s*out/i.test(b));
  if (page.store && (((sentHome || stuck) && noPickup(here.session, page)) || onDelivery(here.session, page)) && (await choosePickup(tabId, page)).ok) {
    const cart = `${page.site}${page.cartPath}`;
    step("cart");
    if (!(await onUrl(tabId, cart))) await go(tabId, cart);
    here = await settle(cart);
    if (!here) return stop("page didn't load");
    sentHome = AWAY.includes(new URL(here.url).pathname);
  }
  if (sentHome && noPickup(here.session, page)) return stop("no pickup chosen");
  if (onDelivery(here.session, page)) return stop("delivery");
  if (new URL(here.url).pathname === checkoutPath && deliveryPage(here.text)) return stop("delivery");
  const steps = [
    { path: page.cartPath, words: ["checkout", "safeway"] },
    { path: `${page.cartPath}/dnf`, words: ["continue", "to", "checkout", "safeway"] },
    { path: checkoutPath, words: ["continue"], samePage: true, optional: true },
  ];
  for (const s of steps) {
    if (new URL(here.url).pathname !== s.path) continue;
    step("checkout");
    const p = await onPage(tabId, "pressCheckout", s, page);
    if (!p?.pressed && s.optional) break;
    if (!p?.pressed) return stop("no button to press");
    if (s.samePage) { step("times"); await until("times"); here = await look(); }
    else {
      const to = await urlChange(tabId, here.url);
      if (!to) return stop("page didn't load");
      here = await settle(to);
    }
    if (!here) return stop("page didn't load");
    // On the checkout page and set for delivery: stopped before Order info's Continue or any pickup step.
    if (new URL(here.url).pathname === checkoutPath && (onDelivery(here.session, page) || deliveryPage(here.text))) return stop("delivery");
  }
  if (new URL(here.url).pathname !== checkoutPath) return stop("not the checkout page");
  if (onDelivery(here.session, page) || deliveryPage(here.text)) return stop("delivery");
  // Free times, Regular or Express (Nov 14), and since Nov 16 Flash too, shown with its price (Sam: "offer flash but
  // show it"). Other paid times aren't offered.
  const free = (w) => !/FLASH/i.test(`${w.id} ${w.words}`) && /\bprice Free\b/i.test(w.words) && !w.off;
  const offered = (w) => !w.off && (free(w) || (/FLASH/i.test(`${w.id} ${w.words}`) && /\bprice \$[\d,]+\.\d\d\b/i.test(w.words)));
  const read = () => onPage(tabId, "readWindows", null, page);
  /** All of the day showing's times: Safeway shows five, and "More times" shows the rest (Nov 14), pressed once. */
  const allTimes = async (r) => {
    if (!r) return r;
    const more = await onPage(tabId, "pressMoreTimes", { path: checkoutPath }, page);
    if (!more?.pressed) return r;
    await until("more", { count: r.windows.length }, 8000);
    return (await read()) ?? r;
  };
  /** A day's tile pressed, then its own times waited for (their ids end in its date), all of them. */
  const openDay = async (label, dd) => {
    step("day");
    await onPage(tabId, "pressDay", { path: checkoutPath, label }, page);
    await until("day", { label, dd }, 8000);
    return allTimes(await read());
  };
  const ddOf = (label) => String(Number(label.match(/[A-Z][a-z]{2}, (\d{1,2}) /)?.[1] ?? 0)).padStart(2, "0");
  step("times");
  await until("times");
  let seen = await read();
  // A time chosen earlier (the last Get ready) folds the pickup step into one line: reopen it once (Sam, Nov 14), then read.
  if (seen && !seen.days.length && !seen.windows.length) {
    // No pickup times and no pickup on the page: set for delivery (Nov 23: this said "pickup times closed").
    const now = await look();
    if (now && (onDelivery(now.session, page) || deliveryPage(now.text))) return stop("delivery");
    const opened = await onPage(tabId, "pressPickupEdit", { path: checkoutPath }, page);
    if (!opened?.pressed) return { ...stop("pickup times closed"), detail: { found: opened?.found ?? null, why: opened?.why ?? "" } };
    await until("timesOpen");
    seen = await read();
  }
  if (!seen) return stop("no pickup times");
  // To pick from, as on Safeway's site (Sam, Nov 14): the days, and one day's free times (the day Safeway shows, or the
  // one asked for, its tile pressed). Nothing is chosen.
  if (list) {
    const days = seen.days.slice(0, 14).map((d) => ({ label: d.label }));
    const tile = list.day ? seen.days.find((d) => d.label === list.day) : seen.days.find((d) => d.active);
    if (list.day && !tile) return stop("pickup day gone");
    const r = tile && !tile.active ? await openDay(tile.label, ddOf(tile.label)) : await allTimes(seen);
    const dd = tile ? ddOf(tile.label) : "";
    const onDay = (w) => !dd || (w.id.match(/(\d{4})-(\d{2})-(\d{2})/)?.[3] ?? "") === dd;
    const times = (r?.windows ?? []).filter((w) => offered(w) && onDay(w)).map((w) => ({ id: w.id, words: w.words }));
    return { stopped: "times", days, day: tile?.label ?? "", times, chosen: null, final: null };
  }
  // The time picked: only exactly that one.
  if (!windowId) return stop("no window");
  let target = seen.windows.find((w) => w.id === windowId) ?? null;
  // Past the first five that day: "More times" first.
  if (!target && seen.windows.some((w) => w.id.endsWith(windowId.slice(-10)))) { seen = await allTimes(seen); target = seen?.windows.find((w) => w.id === windowId) ?? null; }
  if (!target) {
    const date = windowId.match(/(\d{4})-(\d{2})-(\d{2})/);
    const mon = date && ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(date[2]) - 1];
    // The day's number as a number (Dec 7, Prod: Safeway's tiles now say "Dec, 09"; looking for "Dec, 9" missed every day
    // from the 1st to the 9th, and the time picked always came back "pickup day gone").
    const tile = date && seen.days.find((d) => { const m = d.label.match(/ ([A-Z][a-z]{2}), (\d{1,2}) /); return Boolean(m) && m[1] === mon && Number(m[2]) === Number(date[3]); });
    if (!tile) return stop("pickup day gone");
    seen = tile.active ? seen : await openDay(tile.label, date[3]);
    target = seen?.windows.find((w) => w.id === windowId) ?? null;
  }
  if (!target || !offered(target)) return stop("pickup time gone");
  // A paid time (Flash) is chosen only when it's the one Simmer asked for, with its price shown to her.
  step("time");
  const chose = await onPage(tabId, "chooseWindow", { path: checkoutPath, id: target.id, paid: !free(target) }, page);
  if (!chose?.pressed) return stop("couldn't choose the pickup time");
  // The pickup step's own Continue (exactly "Continue", the only one), which Safeway turns on once a time is chosen.
  await until("continueOn", {}, 8000);
  const on = await onPage(tabId, "pressCheckout", { path: checkoutPath, words: ["continue"] }, page);
  if (on?.pressed) await until("picked");
  // The bags she picked for this order (Nov 16): the one switch pressed once if it isn't already that way, then read
  // back until Safeway shows it (its fee, if any, is in the total read next).
  if (typeof bagsOwn === "boolean") {
    step("bags");
    const set = await onPage(tabId, "setBags", { path: checkoutPath, own: bagsOwn }, page);
    if (!set?.ok && !set?.pressed) return stop("couldn't set the bags");
    // Read back by watching the switch (Nov 19: it was read every 250 ms), 5 s at most.
    if (!set.ok && !(await until("bags", { own: bagsOwn }, 5000))?.ok) return stop("couldn't set the bags");
    // Pressed: Safeway may add or take off a bag fee. The total is read only once it has held the same for 2 s
    // (watched, counted again from each change), 10 s at most.
    if (set.pressed && !(await until("settled", {}, 10000))?.ok) return stop("total didn't settle");
  }
  step("read");
  const final = await look();
  if (!final) return stop("page didn't load");
  const bagsNow = (await onPage(tabId, "bagsState", null, page))?.own ?? null;
  return { stopped: "ready", chosen: { id: target.id, words: target.words }, final: { url: final.url, text: final.text, buttons: final.buttons }, bagsOwn: bagsNow };
}

/**
 * Places the order Face ID approved (docs/CHECKOUT.md phase 3): Safeway's cart read first, on its own page, and it must
 * be exactly the products and counts approved; then the same way as a test run to the final page, with exactly the
 * approved pickup time; then the one Place Order press, which page.js makes only when the page says exactly what was
 * approved. Pressed at most once: nothing here loops or tries again. Then the page it lands on is read for Simmer.
 */
async function placeOrder(tabId, page, settings, windowId, expect, jobId) {
  const stop = (stopped, extra = {}) => ({ stopped, pressed: false, chosen: null, final: null, ...extra });
  const cart = await openCart(tabId, page, settings);
  if (cart?.noPickup) return stop("no pickup chosen");
  if (!cart || cart.signedIn === false) return stop(cart ? "signed out" : "page didn't load");
  const key = cart.products.filter((p) => p.inCart).map((p) => `${p.id}x${p.qty || 1}`).sort().join(",");
  if (key !== expect.cart) return stop("cart changed");
  // The bags were set when getting ready; placing never presses the switch, and Place Order checks it's as approved.
  const r = await checkoutReady(tabId, page, windowId, null, null, true);
  if (r.stopped !== "ready") return { ...r, pressed: false };
  const checkoutPath = page.cartPath.replace(/cart$/, "checkout");
  const from = (await chrome.tabs.get(tabId).catch(() => null))?.url ?? "";
  // Safeway turns Place Order on a moment after the pickup time is set (Nov 15, Robin's run: "place order turned
  // off" twice). Wait for it, watching the page, then check everything and press.
  step("check");
  const turnedOn = await onPage(tabId, "waitFor", { until: "placeOn", ms: 15000 }, page);
  if (!turnedOn?.ok) return { ...r, stopped: "not pressed", pressed: false, why: "place order stayed off" };
  // "May I press?" (Nov 19): Simmer says yes only to a placing job still in hand and within its approval, by its own
  // clock, and from then on never calls it failed. No yes (or no answer): nothing is pressed.
  const may = await simmer("POST", { op: "press", id: jobId }, "/api/safeway/jobs", 10_000).catch(() => null);
  if (may?.ok !== true) return { ...r, stopped: "not pressed", pressed: false, why: "simmer said no" };
  const press = await onPage(tabId, "placeOrder", { path: checkoutPath, expect }, page);
  if (press && !press.pressed) return { ...r, stopped: "not pressed", pressed: false, why: String(press.why ?? "") };
  // Pressed, or no answer once Simmer said yes (Nov 19, review: the click may have started Safeway's next page, which
  // ends the script before it answers), reported "unknown", never "not pressed". Whatever happens next, it's never
  // pressed again: read where Safeway lands, for the order number.
  step("confirm");
  const to = await urlChange(tabId, from, 30_000);
  // Safeway's confirmation page fills in a few seconds after it opens (Nov 18: read at once, it was only the header, and
  // Simmer couldn't say the order went through). Watched, not polled: read as soon as its thank-you words show.
  await onPage(tabId, "waitFor", { until: "confirmed", ms: 15000 }, page);
  const after = await onPage(tabId, "look", null, page);
  // `landed`: the address Chrome says the tab moved to after the press, so Simmer can tell the page it read is that one.
  return { stopped: to ? "placed" : "pressed", pressed: press ? true : "unknown", landed: to ?? "", chosen: r.chosen, final: r.final, after: after ? { url: after.url, text: after.text.slice(0, 4000) } : null };
}

/**
 * Waits for the tab to move off `from` and finish loading (events from Chrome in MV3-safe slices, with a limit): the new address, or null.
 * Safeway moves between its cart and checkout both by loading a page and by changing the address in place.
 */
function urlChange(tabId, from, ms = 20_000) {
  return waitTab(tabId, (tab) => Boolean(tab?.url) && tab.url !== from && tab.status === "complete", ms);
}

/**
 * A look at Safeway's checkout (Nov 12, docs/CHECKOUT.md phase 1): the cart page's one Checkout button pressed (Sam:
 * "Checkout only"), the suggestions page's Continue when Safeway shows it ("Continue only"), then the checkout page's
 * Order info Continue and one pickup day, and what each page shows read; nothing further (never a time, never Place
 * Order) is pressed, nothing typed or picked, and no link followed. Each step watches the page or Chrome's events, with
 * one limit (Nov 19: it paused guessed seconds, and a branch for a Checkout link Safeway never had is gone).
 */
async function checkoutLook(tabId, page) {
  const checkoutPath = page.cartPath.replace(/cart$/, "checkout");
  const until = (what, extra = {}, ms = 15000) => onPage(tabId, "waitFor", { until: what, ms, ...extra }, page);
  const shows = { [page.cartPath]: "cart", [`${page.cartPath}/dnf`]: "suggestions", [checkoutPath]: "checkout" };
  const pages = [], pressed = [];
  const read = async () => { const r = await onPage(tabId, "look", null, page); if (r) pages.push(r); return r; };
  step("cart");
  await go(tabId, `${page.site}${page.cartPath}`);
  await until("cart");
  let here = await read();
  if (!here) return { pages, pressed, stopped: "page didn't load" };
  const steps = [
    { path: page.cartPath, words: ["checkout", "safeway"] },
    { path: `${page.cartPath}/dnf`, words: ["continue", "to", "checkout", "safeway"] },
    // Then the checkout page's Order info Continue (Sam, Nov 12), which opens Pickup date & time on the same page. Only a
    // button that says exactly "Continue"; Place Order is never among the words.
    { path: checkoutPath, words: ["continue"], samePage: true, optional: true },
  ];
  for (const s of steps) {
    if (new URL(here.url).pathname !== s.path) continue;
    step("checkout");
    const p = await onPage(tabId, "pressCheckout", s, page);
    pressed.push(p);
    if (!p?.pressed && s.optional) break; // Order info already done: its Continue isn't there to press
    if (!p?.pressed) return { pages, pressed, stopped: "no button to press" };
    if (s.samePage) { step("times"); await until("times"); }
    else {
      const to = await urlChange(tabId, here.url);
      if (!to) break;
      const w = shows[new URL(to).pathname];
      if (w) await until(w);
    }
    here = await read();
    if (!here) break;
  }
  // Then one pickup day (Sam, Nov 12: "a day only"), to see its windows; never a time.
  if (here && new URL(here.url).pathname === checkoutPath) {
    step("day");
    const d = await onPage(tabId, "pressDay", { path: checkoutPath }, page);
    pressed.push(d);
    if (d?.pressed) {
      const dd = String(Number(d.label.match(/[A-Z][a-z]{2}, (\d{1,2}) /)?.[1] ?? 0)).padStart(2, "0");
      await until("day", { label: d.label, dd }, 8000);
      await read();
    }
  }
  return { pages, pressed, stopped: "looked" };
}
