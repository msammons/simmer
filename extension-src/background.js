// The helper's background: does Simmer's Safeway jobs (safeway.js). No timers (26.11.11, Sam: "timer based updates
// feel wrong"): it looks for jobs when Simmer pushes it one, when Chrome starts, and when the panel opens, works until
// none are left, and stops. The phone and the panel both queue jobs in Simmer (which pushes), so both get the same
// thing done the same way. When a job's done it tells an open panel, so the panel shows it at once.
import { runJob, simmer, sleep, store, WrongPasscode } from "./safeway.js";

const VERSION = chrome.runtime.getManifest().version;
/** Whether version `a` is newer than `b`, every part compared (26.11.10.1 is newer than 26.11.10). */
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.runtime.onStartup.addListener(() => check());
chrome.runtime.onInstalled.addListener(() => check());
// A push from Simmer (1.3, Nov 3): a job was just queued. It carries nothing; it only says to look now.
self.addEventListener("push", (e) => { e.waitUntil(check()); });
// The panel opening (it also says which window jobs should use, kept for the session).
chrome.runtime.onMessage.addListener((m) => { if (m?.type === "simmer:check") check(); });

/** The window the panel's open in (jobs use a Safeway tab there, never brought forward), or null. */
const panelWindow = async () => (await chrome.storage.session.get("panelWindow").catch(() => ({})))?.panelWindow ?? null;

let checkPromise = null, recheck = false, subscribing = 0;
let pace = { pause: 1500 };
const API_MS = 15_000;

/**
 * A job's report, kept until Simmer has it (Nov 19: one lost to a dropped connection was gone, and a placed order could
 * then read "not sure"). Sent at once, and whatever is still kept is sent again at the start of the next check; Simmer
 * counts a report sent twice once. One kept for a day is dropped.
 */
const PENDING = "pendingReports";
/** `urgent` (an order's report, Nov 19, review): tried twice more at once, a second and then three apart, before it waits for the next check. */
async function report(body, urgent = false) {
  const kept = (await store.get(PENDING, [])).filter((r) => r.id !== body.id);
  await store.set(PENDING, [...kept, { ...body, keptAt: Date.now() }]);
  for (const wait of urgent ? [1000, 3000, null] : [null]) {
    await sendReports();
    if (wait === null || !(await store.get(PENDING, [])).some((r) => r.id === body.id)) return;
    await sleep(wait);
  }
}
async function sendReports() {
  for (const r of await store.get(PENDING, [])) {
    const { keptAt, ...body } = r;
    let sent = false;
    try { await simmer("POST", body, "/api/safeway/jobs", API_MS); sent = true; }
    catch (e) { if (e instanceof WrongPasscode) throw e; }
    if (sent || Date.now() - keptAt > 24 * 3600_000) await store.set(PENDING, (await store.get(PENDING, [])).filter((x) => x.id !== r.id));
  }
}

/**
 * This helper's own name, made once and kept on this computer: Simmer notes it on each job it hands over, so that when
 * the helper asks again with a job it took neither done nor kept to report, Simmer knows that job was dropped (Chrome
 * stopped the helper mid-job) and says so at once, instead of after its five-minute backstop. Never done again.
 */
async function helperId() {
  let id = await store.get("helperId", "");
  if (!id) { id = crypto.randomUUID(); await store.set("helperId", id); }
  return id;
}

function check() {
  if (checkPromise) { recheck = true; return checkPromise; }
  checkPromise = (async () => {
    const subs = [];
    try {
      do {
        recheck = false;
        if (!(await store.get("address", "")) || !(await store.get("passcode", ""))) continue;
        await sendReports();
        for (;;) {
          // `pending`: the jobs whose reports are kept to send again; any other job this helper took is no longer being done.
          const pending = (await store.get(PENDING, [])).map((x) => x.id);
          const r = await simmer("POST", { op: "next", version: VERSION, panel: Boolean(await panelWindow()), helper: await helperId(), pending }, "/api/safeway/jobs", API_MS);
          const job = r?.job;
          if (r?.settings) pace = { ...pace, ...r.settings }; // Simmer's pace, even with nothing to do (1.2 on)
          // A newer helper in Simmer: reload, which picks up newer files if they're already in this folder (release-helper).
          // Once per version, so files that aren't there yet can't make it reload over and over.
          if (r?.version && newer(r.version, VERSION) && (await store.get("reloadedFor", "")) !== r.version) {
            await store.set("reloadedFor", r.version);
            // A job taken in the same breath goes back, for the reloaded helper to take (Nov 12: one was lost this way).
            if (job) await simmer("POST", { op: "again", id: job.id }, "/api/safeway/jobs", API_MS).catch(() => {});
            chrome.runtime.reload();
            return;
          }
          // Subscribe when Simmer has none made with its key, or when this Chrome's isn't the one Simmer has: Chrome drops an
          // extension's subscription when it reloads (Nov 12: after the update to 26.11.12.1, the phone couldn't wake it).
          if (r?.push?.key && (!r.push.have || (await self.registration.pushManager.getSubscription().catch(() => null))?.endpoint !== r.push.at)) subs.push(subscribe(r.push.key));
          if (!job) break; // nothing left: stop until the next push, Chrome starting, or the panel opening
          pace = { ...pace, ...job.settings };
          job.got = Date.now(); // when it arrived, on this computer's clock (placing counts Simmer's time left from it)
          const out = await runJob(job, await panelWindow()).catch((e) => ({ ok: false, error: "failed", why: String(e) }));
          await report(out.ok ? { op: "done", id: job.id, result: out.result } : { op: "failed", id: job.id, error: out.error, ...(out.why && { why: String(out.why).slice(0, 300) }), ...(out.looked === "in" && { looked: "in" }) }, job.kind === "checkoutPlace");
          chrome.runtime.sendMessage({ type: "simmer:done" }).catch(() => {}); // an open panel shows it at once
          // A person's pace between searches and cart changes; checkout's steps wait on Safeway's page themselves (Nov 19).
          if (!String(job.kind).startsWith("checkout")) await sleep(pace.pause);
        }
        // Wait for any push registration started in this round before checking `recheck` so a wake-up arriving while it
        // settles isn't lost between loop exit and clearing `checkPromise`.
        await Promise.allSettled(subs.splice(0));
      } while (recheck);
    } catch (e) {
      if (!(e instanceof WrongPasscode)) console.error("Safeway jobs", e);
    } finally {
      checkPromise = null;
      if (subs.length) await Promise.allSettled(subs);
    }
  })();
  return checkPromise;
}

/**
 * Gives Simmer a way to wake this helper: a push subscription made with Simmer's public key (silent pushes need no
 * notification from Chrome 121; the "notifications" permission is still required for push in an extension). A
 * subscription made with another key is replaced. Tried at most every ten minutes (kept across worker restarts).
 */
async function subscribe(key) {
  const saved = await chrome.storage.session.get("subscribingAt").catch(() => ({}));
  const last = Math.max(subscribing, Number(saved?.subscribingAt || 0));
  if (Date.now() - last < 600_000) return;
  subscribing = Date.now();
  await chrome.storage.session.set({ subscribingAt: subscribing }).catch(() => {});
  try {
    const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    const pm = self.registration.pushManager;
    let sub = await pm.getSubscription();
    const same = (k) => k && new Uint8Array(k).length === raw.length && new Uint8Array(k).every((x, i) => x === raw[i]);
    if (sub && !same(sub.options?.applicationServerKey)) { await sub.unsubscribe().catch(() => {}); sub = null; }
    sub ??= await pm.subscribe({ userVisibleOnly: false, applicationServerKey: raw });
    await simmer("POST", { op: "push", key, subscription: sub.toJSON() }, "/api/safeway/jobs", API_MS);
  } catch (e) {
    console.error("Simmer can't wake this helper", e);
    // Said to Simmer too (Nov 12), so it shows in Simmer's logs: without it, jobs from the phone wait for the panel.
    await simmer("POST", { op: "note", what: `can't subscribe for wake-ups: ${String(e?.message ?? e)}` }, "/api/safeway/jobs", API_MS).catch(() => {});
  }
}

// For the end-to-end check (scripts/extension-test.mjs), which can't wait for a push.
self.simmerCheck = check;
