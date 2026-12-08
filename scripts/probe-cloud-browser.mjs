// Does safeway.com work from a hosted cloud browser well enough to replace the Chrome helper later? A feasibility probe
// only (Dec 7): it opens Safeway's pages and reads them. It never presses anything on Safeway, never adds to the cart,
// never touches checkout's buttons, and touches nothing in Simmer (no Redis, no helper). Results: docs/CLOUD-BROWSER-PROBE.md.
//
//   npm i --no-save playwright-core            (once; not added to package.json)
//   node scripts/probe-cloud-browser.mjs <steel|bu> signin   Sam signs in to Safeway himself in the live view; profile saved
//   node scripts/probe-cloud-browser.mjs <steel|bu> run      read-only: home, cart, one search, checkout page, then the
//                                                            cart and search again in the same browser (warm)
//
// Keys: put BROWSER_USE_API_KEY (and/or STEEL_API_KEY) in ~/.simmer-probe/keys.env, outside any checkout (or in
// `.env.probe` at the repo root, git-ignored by `.env*`). They are read from there, sent only to the provider, and never
// printed. Profile ids and each run's results are kept outside the
// repo in ~/.simmer-probe/ (state.json, runs.jsonl).
//
// CAPTCHA solving stays OFF, and a challenge is the result, not something to get past: Steel's `solveCaptcha` is off by
// default and sent as false; Browser Use's solver is on by default, so it is turned off at creation and again over CDP,
// read back, and the run stops before any Safeway page if it isn't off. If a solver ever starts, the run stops.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

const [provider, mode] = process.argv.slice(2);
if (!["steel", "bu"].includes(provider) || !["signin", "run"].includes(mode)) {
  console.log("Use: node scripts/probe-cloud-browser.mjs <steel|bu> <signin|run>");
  process.exit(1);
}

const SAFEWAY = "https://www.safeway.com";
// Each page with what shows it has built (the helper's own signs, src/lib/safeway-helper.mjs and extension-src/page.js).
const CART = ["/erums/cart", "/cart|checkout|empty/i.test(document.body.innerText)"];
const SEARCH = ["/shop/search-results.html?q=milk", "!!document.querySelector('product-item-al-v2') || /no (search )?results for/i.test(document.body.innerText)"];
const PAGES = [
  ["home", "/", "document.readyState === 'complete' && document.body.innerText.length > 500"],
  ["cart", ...CART],
  ["search", ...SEARCH],
  ["checkout", "/erums/checkout", "/pickup date & time|schedule pickup time/i.test(document.body.innerText) || /place order/i.test(document.body.innerText)"],
  ["cart again", ...CART],
  ["search again", ...SEARCH],
];
const BLOCK_TEXT = /incapsula|request unsuccessful|access denied|pardon our interruption|verify (that )?you are (a )?human|are you a robot|press (&|and) hold|unusual (traffic|activity)/i;
const BLOCK_HTML = /_Incapsula_Resource|incident_id|px-captcha|captcha-delivery|hcaptcha\.com\/captcha|geo\.captcha/i;

const dir = join(homedir(), ".simmer-probe");
mkdirSync(dir, { recursive: true });
const statePath = join(dir, "state.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
const saveState = () => writeFileSync(statePath, JSON.stringify(state, null, 2));

function key(name) {
  const files = [join(dir, "keys.env"), new URL("../.env.probe", import.meta.url)];
  const env = files.filter((f) => existsSync(f)).map((f) => readFileSync(f, "utf8")).join("\n");
  const line = env.split("\n").find((l) => l.trim().startsWith(`${name}=`));
  const v = (line ? line.slice(line.indexOf("=") + 1) : process.env[name] ?? "").trim().replace(/^["']|["']$/g, "");
  if (!v) { console.log(`No ${name} in ~/.simmer-probe/keys.env (or .env.probe at the repo root).`); process.exit(1); }
  return v;
}

async function call(url, init, what) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body; try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text.slice(0, 300) }; }
  if (!res.ok) { const e = new Error(`${what}: ${res.status} ${JSON.stringify(body).slice(0, 300)}`); e.status = res.status; e.body = body; throw e; }
  return body;
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Providers: open a browser (proxy on, solver off, saved profile), close it, and read what it used. ----

const steel = {
  name: "Steel",
  async open(signin) {
    const k = key("STEEL_API_KEY");
    const body = { useProxy: true, solveCaptcha: false, timeout: 900000, persistProfile: true, dimensions: { width: 1280, height: 900 } };
    if (!signin) {
      if (!state.steelProfile) throw new Error("No saved Steel profile: run signin first.");
      body.profileId = state.steelProfile;
    }
    const s = await call("https://api.steel.dev/v1/sessions", { method: "POST", headers: { "steel-api-key": k, "content-type": "application/json" }, body: JSON.stringify(body) }, "Steel session");
    if (s.solveCaptcha === true) throw new Error("Steel says CAPTCHA solving is on; stopping.");
    return { id: s.id, cdp: s.websocketUrl, live: s.debugUrl };
  },
  async close(b) {
    const k = key("STEEL_API_KEY");
    const h = { "steel-api-key": k };
    await call(`https://api.steel.dev/v1/sessions/${b.id}/release`, { method: "POST", headers: h }, "Steel release").catch((e) => console.log(e.message));
    await pause(6000); // Steel's cost reads 0 for about 5 s after release
    const s = await call(`https://api.steel.dev/v1/sessions/${b.id}`, { headers: h }, "Steel session").catch(() => ({}));
    const c = await call(`https://api.steel.dev/v1/sessions/${b.id}/cost`, { headers: h }, "Steel cost").catch(() => ({}));
    if (s.profileId) { state.steelProfile = s.profileId; saveState(); }
    return { proxyMb: s.proxyBytesUsed != null ? s.proxyBytesUsed / 1e6 : null, cost: c.totalCost ?? null, browserSeconds: s.duration != null ? s.duration / 1000 : null };
  },
  async guard() {},
};

const bu = {
  name: "Browser Use",
  base: "https://api.browser-use.com/api/v4",
  headers() { return { "X-Browser-Use-API-Key": key("BROWSER_USE_API_KEY"), "content-type": "application/json" }; },
  async open(signin) {
    if (signin && !state.buProfile) {
      const p = await call(`${this.base}/profiles`, { method: "POST", headers: this.headers(), body: JSON.stringify({ name: "simmer-probe" }) }, "Browser Use profile");
      state.buProfile = p.id; saveState();
    }
    if (!state.buProfile) throw new Error("No saved Browser Use profile: run signin first.");
    const body = { proxyCountryCode: "us", solveCaptchas: false, timeout: 20, profileId: state.buProfile };
    let s;
    try {
      s = await call(`${this.base}/browsers`, { method: "POST", headers: this.headers(), body: JSON.stringify(body) }, "Browser Use browser");
    } catch (e) {
      // Their docs: "some US projects return 422 for this field". Then the solver is turned off over CDP (guard) instead.
      if (e.status !== 422 || !/solveCaptchas/i.test(JSON.stringify(e.body))) throw e;
      console.log("Browser Use refused solveCaptchas at creation; turning the solver off over CDP before any page loads.");
      delete body.solveCaptchas;
      s = await call(`${this.base}/browsers`, { method: "POST", headers: this.headers(), body: JSON.stringify(body) }, "Browser Use browser");
    }
    return { id: s.id, cdp: s.cdpUrl, live: s.liveUrl };
  },
  async close(b) {
    await call(`${this.base}/browsers/${b.id}`, { method: "PATCH", headers: this.headers(), body: JSON.stringify({ action: "stop" }) }, "Browser Use stop").catch((e) => console.log(e.message));
    await pause(6000);
    const s = await call(`${this.base}/browsers/${b.id}`, { headers: this.headers() }, "Browser Use browser").catch(() => ({}));
    const num = (v) => (v == null || v === "" ? null : Number(v));
    const cost = num(s.proxyCost) != null || num(s.browserCost) != null ? (num(s.proxyCost) ?? 0) + (num(s.browserCost) ?? 0) : null;
    const secs = s.startedAt && s.finishedAt ? (Date.parse(s.finishedAt) - Date.parse(s.startedAt)) / 1000 : null;
    return { proxyMb: num(s.proxyUsedMb), cost, browserSeconds: secs };
  },
  // The solver off, read back, before any Safeway page; a solver start at any point stops the run.
  async guard(browser, run) {
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send("BrowserUse.setCaptchaSolverEnabled", { enabled: false });
    const got = await cdp.send("BrowserUse.getCaptchaSolverEnabled");
    if (got?.enabled !== false) throw new Error(`Browser Use's CAPTCHA solver didn't turn off (${JSON.stringify(got)}); stopping.`);
    cdp.on("BrowserUse.captchaSolverStarted", () => { run.solverStarted = true; });
  },
};

const P = provider === "steel" ? steel : bu;

// ---- Reading a page: blocked or not, signed in or not, seconds, bytes the page pulled in. ----

async function look(page) {
  return page.evaluate(([textRe, htmlRe]) => {
    const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const header = document.querySelector("header") ?? document.body;
    const signIn = [...header.querySelectorAll("a,button")].some((el) => visible(el) && /^sign in$/i.test((el.innerText || el.getAttribute("aria-label") || "").trim()));
    const text = document.body?.innerText ?? "";
    const html = document.documentElement.outerHTML;
    const t = text.match(new RegExp(textRe, "i"));
    const h = html.match(new RegExp(htmlRe, "i"));
    return { title: document.title.slice(0, 80), path: location.pathname, signIn, blockMark: (t?.[0] || h?.[0] || "").slice(0, 40), words: text.length, text: /pickup date & time|schedule pickup time/i.test(text) ? "pickup" : "",
      // Its headings and button words (short, no addresses or names), to see what a page offers when a sign is missing.
      offers: [...document.querySelectorAll("h1,h2,h3,button")].filter(visible).map((el) => (el.innerText || "").trim().split("\n")[0].slice(0, 30)).filter((w) => w && !/\d{3}|@/.test(w)).slice(0, 25) };
  }, [BLOCK_TEXT.source, BLOCK_HTML.source]);
}

async function visit(page, cdp, name, path, built = "true") {
  let bytes = 0;
  const onDone = (e) => { bytes += e.encodedDataLength || 0; };
  cdp.on("Network.loadingFinished", onDone);
  const t0 = Date.now();
  let status = null, error = null, ready = null, shown = null;
  try {
    const res = await page.goto(SAFEWAY + path, { waitUntil: "domcontentloaded", timeout: 60000 });
    status = res?.status() ?? null;
    ready = (Date.now() - t0) / 1000;
    // Built: the page's own content is there (Safeway's pages keep loading trackers, so "quiet" never comes).
    shown = await page.waitForFunction(built, null, { timeout: 30000 }).then(() => (Date.now() - t0) / 1000, () => null);
    await pause(3000); // what a page pulls in just after it's built still counts toward its bytes
  } catch (e) { error = e.message.split("\n")[0].slice(0, 120); }
  let seen = await look(page).catch(() => ({}));
  // Safeway shows Sign In for a moment while the page builds (the helper holds before believing it): look once more.
  if (seen.signIn) { await pause(4000); seen = await look(page).catch(() => seen); }
  cdp.off("Network.loadingFinished", onDone);
  const blocked = status === 403 || status === 429 || !!seen.blockMark;
  const signedOut = seen.signIn || /\/account\/sign-in/.test(seen.path || "");
  return { name, status, path: seen.path, title: seen.title, blocked, blockMark: seen.blockMark || null, signedIn: !signedOut, ready: ready && +ready.toFixed(1), built: shown && +shown.toFixed(1), pickup: name === "checkout" ? seen.text === "pickup" : undefined, offers: name === "checkout" || !shown ? seen.offers : undefined, kb: Math.round(bytes / 1024), error };
}

// ---- Main ----

const { chromium } = await import("playwright-core").catch(() => {
  console.log("Needs playwright-core: npm i --no-save playwright-core");
  process.exit(1);
});

const run = { provider: P.name, mode, when: new Date().toISOString(), pages: [], solverStarted: false };
let b, browser;
try {
  b = await P.open(mode === "signin");
  browser = await chromium.connectOverCDP(b.cdp, { timeout: 60000 });
  await P.guard(browser, run);
  const context = browser.contexts()[0] ?? (await browser.newContext());
  const page = context.pages()[0] ?? (await context.newPage());
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");

  if (mode === "signin") {
    await page.goto(`${SAFEWAY}/account/sign-in.html`, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
    console.log(`\n${P.name} live view (works like a password until this browser closes; don't share it):\n${b.live}\n`);
    console.log("Sam: sign in to Safeway there (Google sign-in is yours), let the home page load, then press Enter here.");
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question("");
    rl.close();
    run.pages.push(await visit(page, cdp, "home", "/"));
  } else {
    for (const [name, path, built] of PAGES) {
      if (run.solverStarted) break;
      const r = await visit(page, cdp, name, path, built);
      run.pages.push(r);
      if (r.blocked) break; // a challenge is the result; don't keep knocking
    }
  }
} catch (e) {
  run.error = e.message.slice(0, 300);
} finally {
  await browser?.close().catch(() => {});
  if (b) Object.assign(run, await P.close(b));
}

if (run.solverStarted) run.error = "A CAPTCHA solver started; run stopped.";
appendFileSync(join(dir, "runs.jsonl"), JSON.stringify(run) + "\n");

console.log(`\n${run.provider} ${run.mode} at ${run.when}${run.error ? `\nError: ${run.error}` : ""}`);
for (const p of run.pages) {
  if (p.offers && (!p.built || p.pickup === false)) console.log(`  ${p.name}: ${p.offers.join(" | ")}`);
  console.log(`  ${p.name.padEnd(13)} ${p.blocked ? `BLOCKED (${p.status ?? "-"} ${p.blockMark ?? ""})` : `ok ${p.status ?? "-"}`}  ${p.signedIn ? "signed in" : "SIGNED OUT"}  ready ${p.ready ?? "-"}s, built ${p.built ?? "never"}s  ${p.kb} KB  ${p.path ?? ""}${p.pickup === undefined ? "" : p.pickup ? "  pickup times shown" : "  NO pickup times"}${p.error ? `  ${p.error}` : ""}`);
}
console.log(`  proxy ${run.proxyMb != null ? run.proxyMb.toFixed(1) + " MB" : "unknown"}, browser ${run.browserSeconds != null ? Math.round(run.browserSeconds) + " s" : "unknown"}, cost ${run.cost != null ? "$" + Number(run.cost).toFixed(3) : "unknown"}`);
