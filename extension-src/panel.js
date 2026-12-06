// The panel beside the page: after a one-time setup (Simmer's address and the household passcode), it shows Simmer
// itself, opening on Shop, so the computer and the phone work the same. The passcode goes to Simmer by message, never
// in the address. Opening the panel tells the background to look for jobs now (no timers, 26.11.11).
import { simmer, store, WrongPasscode } from "./safeway.js";

const app = typeof document !== "undefined" ? document.getElementById("app") : null;
const frame = typeof document !== "undefined" ? document.getElementById("simmer") : null;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

if (typeof chrome !== "undefined" && chrome.windows && typeof window !== "undefined" && frame) {
  // Which window jobs use (a Safeway tab here, never brought forward), kept for the session; gone when the panel closes.
  chrome.windows.getCurrent().then((w) => chrome.storage.session.set({ panelWindow: w.id })).catch(() => {});
  window.addEventListener("pagehide", () => { chrome.storage.session.remove("panelWindow").catch(() => {}); });
  // A job done: Simmer, framed here, shows it at once.
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type !== "simmer:done" || frame.hidden) return;
    store.get("address", "").then((saved) => {
      const address = origin(saved);
      if (address) frame.contentWindow?.postMessage({ type: "simmer:jobs-changed" }, address);
    }).catch(() => {});
  });
}

function setup({ address = "", error = "", busy = false } = {}) {
  if (!app || !frame) return;
  frame.hidden = true;
  frame.removeAttribute("src");
  app.hidden = false;
  app.innerHTML = `
    <header><img src="icon.png" alt="" width="28" height="28" /><span>Simmer</span></header>
    <h1>Welcome</h1>
    <p class="muted">Type Simmer's address and the household passcode, the same one Simmer asks for.</p>
    <form id="pc" class="stack">
      <label class="sr-only" for="address">Simmer's address</label>
      <input id="address" inputmode="url" placeholder="Simmer's address" autocomplete="url" value="${esc(address)}" ${busy ? "disabled" : ""} ${address ? "" : "autofocus"} />
      <label class="sr-only" for="code">Passcode</label>
      <input id="code" type="password" placeholder="Passcode" autocomplete="current-password" ${busy ? "disabled" : ""} ${address ? "autofocus" : ""} />
      ${error ? `<p class="warn" role="alert">${esc(error)}</p>` : ""}
      <button class="btn primary" ${busy ? "disabled" : ""}>${busy ? "Checking…" : "Continue"}</button>
    </form>`;
  app.querySelector("#pc").onsubmit = (e) => { e.preventDefault(); save(app.querySelector("#address").value, app.querySelector("#code").value); };
}

/** "simmer-x.vercel.app" or a full link → "https://simmer-x.vercel.app", or "" if it isn't one of the apps' addresses. */
export function origin(typed) {
  try {
    const raw = String(typed ?? "").trim();
    if (!raw) return "";
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/i.test(u.hostname) ? `https://${u.hostname}` : "";
  } catch { return ""; }
}

async function save(typed, code) {
  const address = origin(typed);
  if (!address) return setup({ address: typed, error: "That address doesn't look right." });
  const trimmed = String(code ?? "").trim();
  if (!trimmed) return setup({ address, error: "Type the passcode." });
  setup({ address, busy: true });
  await store.set("address", address);
  await store.set("passcode", trimmed);
  await open();
}

/** Shows Simmer, once the passcode's known to work (a dropped connection still shows it; Simmer says so itself). */
async function open() {
  if (!app || !frame) return;
  const address = origin(await store.get("address", ""));
  if (!address || !(await store.get("passcode", ""))) return setup({ address });
  try { await simmer("GET", null, "/api/safeway/jobs", 15_000); }
  catch (e) { if (e instanceof WrongPasscode) return setup({ address, error: "Wrong passcode." }); }
  app.hidden = true;
  frame.hidden = false;
  frame.src = `${address}/?open=shop`;
  chrome.runtime.sendMessage({ type: "simmer:check" }).catch(() => {}); // set up: the background looks for jobs now
}

if (typeof window !== "undefined" && frame) {
  // Simmer, framed here, asks for the passcode when it starts, and says when the passcode was turned down.
  window.addEventListener("message", async (e) => {
    const address = origin(await store.get("address", ""));
    if (frame.hidden || !address || e.source !== frame.contentWindow || e.origin !== address) return;
    if (e.data?.type === "simmer:ready") {
      const passcode = await store.get("passcode", "");
      if (passcode) frame.contentWindow?.postMessage({ type: "simmer:passcode", passcode }, address);
    }
    if (e.data?.type === "simmer:signed-out") setup({ address, error: "Wrong passcode." });
    // A job queued from here (Nov 12): look for it now, without waiting for Simmer's wake-up push.
    if (e.data?.type === "simmer:queued") chrome.runtime.sendMessage({ type: "simmer:check" }).catch(() => {});
  });
  open();
}
