// Face ID for ordering (docs/CHECKOUT.md, "Each order", Nov 12): each phone in the household sets up a passkey in
// Settings → Ordering, and placing an order will need a Face ID check on one of them. This file only sets them up and
// checks them, single use; nothing here approves or places an order. Every set-up and every check, ok or not, is recorded.
// Adding a phone (Sam, Nov 12, after the outside review): the passcode alone sets up the first phone; after that a new
// phone asks, a phone that already has Face ID approves it with Face ID, and only then can the new one set up.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { randomBytes, randomInt } from "node:crypto";
import { cleanSettings, loadSettings, needsFaceId, record, saveSettings, type CheckoutSettings } from "./checkout";
import { AppError } from "./errors";
import { atomically, NS, readTab, resetTabs, writeTab } from "./store";
import { json, kv, resetKv, secs } from "./kv";
import { TZ } from "./time";

export type Passkey = { id: string; publicKey: string; counter: number; name: string; created: string };
export type Purpose = "register" | "check" | "approve";
export type Checked = { ok: boolean; credentialId?: string; why?: string };
/** A result with what the library said went wrong, kept for the record only (never sent to the phone). */
type Inner = Checked & { error?: string };

/** A challenge is good for 2 minutes, the same as an approval (docs/CHECKOUT.md). */
export const CHALLENGE_MS = 2 * 60_000;
/** A new phone's request to be added is good for 5 minutes (Sam, Nov 12). */
export const ADD_MS = 5 * 60_000;

// ---- where Simmer is: the passkey belongs to the address the phone is on

/**
 * The site's id and address, from the request's host. Https everywhere but on this computer (localhost), where the
 * browser allows Face ID over http. The browser itself binds the passkey to the address it's on, so a wrong host only
 * makes the check fail; it can't make one pass.
 */
export function site(req: Request): { rpID: string; origin: string } {
  const host = (req.headers.get("host") || new URL(req.url).host).toLowerCase();
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/.test(host)) throw new AppError("Face ID can't be used from this address.");
  const rpID = host.replace(/:\d+$/, "");
  const local = rpID === "localhost" || rpID.endsWith(".localhost");
  return { rpID, origin: `${local ? "http" : "https"}://${host}` };
}

// ---- short-lived things kept on the server: challenges and a new phone's request

/** A challenge; one for approving a new phone carries that request's token, so it can approve only that one. */
type Challenge = { purpose: Purpose; created: number; rpID: string; token?: string };
const CHALLENGE_KEY = `${NS}:checkout-challenge:`;

const keepChallenge = (challenge: string, c: Challenge) => kv().set(CHALLENGE_KEY + challenge, JSON.stringify(c), { ex: secs(CHALLENGE_MS) });
/** The challenge, taken out as it's read: whatever happens next, it can't be used again. */
const takeChallenge = async (challenge: string) => json<Challenge>(await kv().getdel(CHALLENGE_KEY + challenge));

/** The challenge the phone signed, read from its answer (the library checks it again against the one taken). */
function challengeOf(response: { response?: { clientDataJSON?: unknown } } | null | undefined): string {
  const raw = response?.response?.clientDataJSON;
  if (typeof raw !== "string" || raw.length > 4096) return "";
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))?.challenge;
    return typeof c === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(c) ? c : "";
  } catch { return ""; }
}

/**
 * The challenge for this answer, if it's good: there, never used, for this purpose, on this site, under 2 minutes old.
 * It's taken out first, so a failed check uses it up too.
 */
async function goodChallenge(req: Request, response: unknown, purpose: Purpose, now = Date.now()): Promise<{ challenge: string; token?: string } | { why: string }> {
  const challenge = challengeOf(response as { response?: { clientDataJSON?: unknown } });
  if (!challenge) return { why: "That Face ID answer couldn't be read." };
  const c = await takeChallenge(challenge);
  if (!c) return { why: "That Face ID check was already used or ran out. Try again." };
  if (c.purpose !== purpose) return { why: "That Face ID check was for something else. Try again." };
  if (!(now - c.created <= CHALLENGE_MS)) return { why: "That Face ID check ran out. Try again." };
  if (c.rpID !== site(req).rpID) return { why: "That Face ID check came from somewhere else." };
  return { challenge, token: c.token };
}

// ---- passkeys, in the "Checkout passkeys" tab: by position (id, public key, counter, name, created), the header optional

const TAB = "Checkout passkeys";
const HEADERS = ["id", "public key", "counter", "name", "created"];

const passkeyOf = (r: string[]): Passkey | null => {
  const counter = Number(r[2]);
  if (!r[0] || !r[1] || !Number.isInteger(counter) || counter < 0) return null; // a row that doesn't read never passes a check
  return { id: r[0], publicKey: r[1], counter, name: r[3] ?? "", created: r[4] ?? "" };
};
const rowOf = (p: Passkey) => [p.id, p.publicKey, String(p.counter), p.name, p.created];

export async function loadPasskeys(): Promise<Passkey[]> {
  const rows = await readTab(TAB);
  return rows.slice(rows[0]?.[0] === "id" ? 1 : 0).map(passkeyOf).filter((p): p is Passkey => p !== null);
}
export const passkeyCount = async () => (await loadPasskeys()).length;

/**
 * Adds a phone's passkey, unless it's there already; one transaction (Nov 19: read and written back separately, two
 * set-ups at once could drop one). Answers whether it was added.
 */
const addPasskey = atomically(async (p: Passkey, approved: boolean): Promise<"ok" | "exists" | "needs-approval"> => {
  const rows = await readTab(TAB);
  const start = rows[0]?.[0] === "id" ? 1 : 0;
  const existing = rows.slice(start).filter((r) => r[0]);
  if (existing.some((r) => r[0] === p.id)) return "exists";
  if (existing.length > 0 && !approved) return "needs-approval";
  await writeTab(TAB, [...(rows.length ? rows : [HEADERS]), rowOf(p)]);
  return "ok";
});

/**
 * Moves a passkey's count up to `counter`, only if that's still up from what's kept, in one transaction (Nov 19): two
 * checks at once with the same count can't both pass. Answers whether it moved (or didn't need to: phones that don't count).
 */
const moveCounter = atomically(async (id: string, from: number, counter: number): Promise<boolean> => {
  const keys = await loadPasskeys();
  const now = keys.find((k) => k.id === id)?.counter;
  if (now === undefined || now !== from) return false;
  if (counter === from) return true;
  const rows = await readTab(TAB);
  const start = rows[0]?.[0] === "id" ? 1 : 0;
  await writeTab(TAB, rows.map((r, i) => (i >= start && r[0] === id ? [r[0], r[1], String(counter), ...r.slice(3)] : r)));
  return true;
});

/** "Face ID on this device, Nov 12", by the household's calendar. */
const nameNow = (at: Date) => `Face ID on this device, ${at.toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" })}`;

// ---- adding a phone once one has Face ID: the new phone asks, a phone with Face ID approves, the new one sets up

/**
 * The one request to be added (a new one replaces it): a token only the new phone gets, a 6-digit code shown on both
 * phones so the person approving can see it's the right one, and when it was made. The approval is kept under its own
 * key, by token, so a request replaced while it was being approved can never come back approved.
 */
type Add = { token: string; code: string; created: number };
const ADD_KEY = `${NS}:checkout-add`;
const APPROVED_KEY = `${NS}:checkout-add-approved:`;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const currentAdd = async (now = Date.now()): Promise<Add | null> => {
  const a = json<Add>(await kv().get(ADD_KEY));
  return a && TOKEN.test(a.token ?? "") && now - a.created <= ADD_MS ? a : null;
};
const isApproved = async (token: string) => Boolean(await kv().get(APPROVED_KEY + token));

/** The new phone: ask to be added. Only once a phone has Face ID; the first sets up with the passcode alone. */
export async function askToAdd(): Promise<{ token: string; code: string }> {
  if (!(await passkeyCount())) throw new AppError("No device has Face ID yet, so this one can set it up straight away.");
  const add: Add = { token: randomBytes(32).toString("base64url"), code: String(randomInt(0, 1_000_000)).padStart(6, "0"), created: Date.now() };
  await kv().set(ADD_KEY, JSON.stringify(add), { ex: secs(ADD_MS) });
  await record("face id add asked", { code: add.code });
  return { token: add.token, code: add.code };
}

/** The new phone: whether its own request (by token) is still waiting, approved, or gone (Nov 18). */
export async function addStatus(token: string): Promise<"waiting" | "approved" | "gone"> {
  const a = await currentAdd();
  if (!a || a.token !== token) return "gone";
  return (await isApproved(token)) ? "approved" : "waiting";
}

/** A phone with Face ID: the code of the request waiting for approval, if there is one. */
export async function addWaiting(): Promise<{ code: string } | null> {
  const a = await currentAdd();
  return a && !(await isApproved(a.token)) ? { code: a.code } : null;
}

/** A phone with Face ID: a Face ID check to approve the request waiting now (and only that one). */
export async function approveOptions(req: Request): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; code: string }> {
  const a = await currentAdd();
  if (!a || (await isApproved(a.token))) throw new AppError("There's no new device waiting. Tap Add this device on it first.");
  return { options: await authOptions(req, "approve", a.token), code: a.code };
}

/** A phone with Face ID: approve the new phone, if Face ID passes and the request it was for is still the one waiting. */
export async function verifyApprove(req: Request, response: unknown): Promise<Checked> {
  let out: Inner & { code?: string; token?: string } = await checking(req, response, "approve");
  if (out.ok) {
    const a = await currentAdd();
    if (!a || !out.token || a.token !== out.token) out = { ok: false, credentialId: out.credentialId, why: "That new device's request ran out or was replaced. Ask again on the new device." };
    else {
      await kv().set(APPROVED_KEY + a.token, JSON.stringify({ by: out.credentialId, at: Date.now() }), { ex: secs(ADD_MS - (Date.now() - a.created)) });
      out = { ...out, code: a.code };
    }
  }
  await record("face id add approved", { ok: out.ok, credentialId: out.credentialId ?? idOf(response), code: out.code ?? "", why: out.why ?? "", error: out.error ?? "" });
  return { ok: out.ok, credentialId: out.credentialId, why: out.why };
}

/** Why a new phone can't set up with this token yet, or null when it can (unexpired, and approved). */
async function addRefused(token: string | undefined): Promise<string | null> {
  const a = await currentAdd();
  if (!token || !TOKEN.test(token) || !a || a.token !== token) return "Another device already has Face ID. Tap Add this device, then approve it there.";
  if (!(await isApproved(token))) return `Approve this device on the other device first: it shows ${a.code}.`;
  return null;
}

// ---- setting up Face ID

/** With a phone already set up, `token` must be an approved request to add this one (see above). */
export async function registrationOptions(req: Request, token?: string): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const { rpID } = site(req);
  const have = await loadPasskeys();
  if (have.length) {
    const why = await addRefused(token);
    if (why) { await record("face id set up refused", { why }); throw new AppError(why); }
  }
  const options = await generateRegistrationOptions({
    rpName: "Simmer",
    rpID,
    userName: "Simmer household",
    userDisplayName: "Simmer household",
    attestationType: "none",
    // A phone already set up isn't set up twice.
    excludeCredentials: have.map((p) => ({ id: p.id })),
    // Face ID itself (not just a tap), kept on the phone so it can be found without a name.
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    timeout: CHALLENGE_MS,
  });
  await keepChallenge(options.challenge, { purpose: "register", created: Date.now(), rpID, ...(have.length && { token }) });
  return options;
}

export async function verifyRegistration(req: Request, response: unknown): Promise<Checked> {
  const out = await registering(req, response);
  await record("face id set up", { ok: out.ok, credentialId: out.credentialId ?? idOf(response), why: out.why ?? "", error: out.error ?? "" });
  return { ok: out.ok, credentialId: out.credentialId, why: out.why };
}

async function registering(req: Request, response: unknown): Promise<Inner> {
  const good = await goodChallenge(req, response, "register");
  if ("why" in good) return { ok: false, why: good.why };
  const { rpID, origin } = site(req);
  let v: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    v = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON, expectedChallenge: good.challenge, expectedOrigin: origin, expectedRPID: rpID,
      requireUserPresence: true, requireUserVerification: true,
    });
  } catch (e) {
    return { ok: false, why: "Face ID couldn't be set up.", ...detail(e) };
  }
  if (!v.verified || !v.registrationInfo.userVerified) return { ok: false, why: "Face ID couldn't be set up." };
  const { credential } = v.registrationInfo;
  if (!/^[A-Za-z0-9_-]{1,1024}$/.test(credential.id) || !Number.isInteger(credential.counter) || credential.counter < 0) {
    return { ok: false, why: "Face ID couldn't be set up." };
  }
  const have = await loadPasskeys();
  if (have.some((p) => p.id === credential.id)) return { ok: false, credentialId: credential.id, why: "Face ID is already set up here." };
  if (have.length) {
    // Checked again here, as phones may have been set up since the challenge; the approval is taken out in one step,
    // so of two set-ups sent at once with one approval only one is added.
    const why = await addRefused(good.token);
    if (why) return { ok: false, credentialId: credential.id, why };
    if (!(await kv().getdel(APPROVED_KEY + good.token))) return { ok: false, credentialId: credential.id, why: "That approval was already used. Ask again on this device." };
    await kv().del(ADD_KEY);
  }
  const now = new Date();
  const added = await addPasskey({
    id: credential.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"), counter: credential.counter,
    name: nameNow(now), created: now.toISOString(),
  }, have.length > 0);
  if (added === "exists") return { ok: false, credentialId: credential.id, why: "Face ID is already set up here." };
  if (added === "needs-approval") return { ok: false, credentialId: credential.id, why: "Another device already has Face ID. Tap Add this device, then approve it there." };
  if (have.length) await record("face id phone added", { credentialId: credential.id, phones: have.length + 1 });
  return { ok: true, credentialId: credential.id };
}

// ---- a Face ID check

export const checkOptions = (req: Request) => authOptions(req, "check");

async function authOptions(req: Request, purpose: "check" | "approve", token?: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const { rpID } = site(req);
  const have = await loadPasskeys();
  if (!have.length) throw new AppError("Face ID isn't set up yet. Set it up in Settings.");
  const options = await generateAuthenticationOptions({
    rpID, allowCredentials: have.map((p) => ({ id: p.id })), userVerification: "required", timeout: CHALLENGE_MS,
  });
  await keepChallenge(options.challenge, { purpose, created: Date.now(), rpID, ...(token && { token }) });
  return options;
}

export async function verifyCheck(req: Request, response: unknown): Promise<Checked> {
  const out = await checking(req, response, "check");
  await record("face id check", { ok: out.ok, credentialId: out.credentialId ?? idOf(response), why: out.why ?? "", error: out.error ?? "" });
  return { ok: out.ok, credentialId: out.credentialId, why: out.why };
}

async function checking(req: Request, response: unknown, purpose: "check" | "approve"): Promise<Inner & { token?: string }> {
  // The challenge is taken before anything else, so a check for an unknown passkey uses it up too.
  const good = await goodChallenge(req, response, purpose);
  if ("why" in good) return { ok: false, why: good.why };
  const id = idOf(response);
  const key = id ? (await loadPasskeys()).find((p) => p.id === id) : undefined;
  if (!key) return { ok: false, why: "Face ID here isn't set up for ordering." };
  const { rpID, origin } = site(req);
  let v: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    v = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON, expectedChallenge: good.challenge, expectedOrigin: origin, expectedRPID: rpID,
      credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.publicKey, "base64url")), counter: key.counter },
      requireUserVerification: true,
    });
  } catch (e) {
    return { ok: false, credentialId: key.id, why: "Face ID didn't match.", ...detail(e) };
  }
  const info = v.authenticationInfo;
  if (!v.verified || !info?.userVerified || info.credentialID !== key.id) return { ok: false, credentialId: key.id, why: "Face ID didn't match." };
  // The library checks this too; kept here so it holds whatever the library does. Phones that don't count (always 0)
  // pass; once a phone has counted, the count must go up, or the answer may be a copy.
  if (!Number.isInteger(info.newCounter) || info.newCounter < 0 || ((info.newCounter > 0 || key.counter > 0) && info.newCounter <= key.counter)) {
    return { ok: false, credentialId: key.id, why: "Face ID here answered out of order. Try again." };
  }
  if (!(await moveCounter(key.id, key.counter, info.newCounter))) return { ok: false, credentialId: key.id, why: "Face ID here answered out of order. Try again." };
  return { ok: true, credentialId: key.id, token: good.token };
}

/** What a phone's Face ID answer must look like before it's looked at at all (in a request); anything else is no answer. */
export function answerOf(r: unknown) {
  const a = r as { id?: unknown; response?: { clientDataJSON?: unknown } } | null;
  return a && typeof a.id === "string" && a.id.length <= 1024 && typeof a.response?.clientDataJSON === "string" ? a : null;
}

// ---- ordering's settings, guarded by Face ID (Sam, Nov 13)

/**
 * Saves ordering's settings. Turning on, raising the limit, or changing the store or card needs a Face ID check from a
 * phone already set up, sent with the change (check-options, then the answer: single use, as any check); with no phone
 * set up those are refused. Turning off and lowering the limit need nothing. The check that allowed a change is recorded
 * with it, and a refused change is recorded too.
 */
const sameCheckoutSettings = (a: CheckoutSettings, b: CheckoutSettings) =>
  a.on === b.on && a.limitCents === b.limitCents && a.store === b.store && a.card === b.card;

const checkOrSaveDirect = atomically(async (clean: CheckoutSettings): Promise<{ saved: CheckoutSettings } | { before: CheckoutSettings }> => {
  const before = await loadSettings();
  if (!needsFaceId(before, clean)) return { saved: await saveSettings(clean, { faceId: "not needed" }) };
  return { before };
});

const saveWithFaceId = atomically(async (expectedBefore: CheckoutSettings, clean: CheckoutSettings, faceId: string): Promise<CheckoutSettings | null> => {
  const now = await loadSettings();
  if (!sameCheckoutSettings(now, expectedBefore)) return null;
  return saveSettings(clean, { faceId });
});

export async function changeSettings(req: Request, next: CheckoutSettings, response: unknown): Promise<{ ok: true; settings: CheckoutSettings } | { ok: false; why: string }> {
  const clean = cleanSettings(next);
  const direct = await checkOrSaveDirect(clean);
  if ("saved" in direct) return { ok: true, settings: direct.saved };
  const refuse = async (why: string) => {
    await record("settings refused", { on: clean.on, limitCents: clean.limitCents, store: clean.store, card: clean.card, why });
    return { ok: false as const, why };
  };
  if (!(await passkeyCount())) return refuse("Set up Face ID first.");
  if (!response) return refuse("That change needs Face ID.");
  const c = await verifyCheck(req, response);
  if (!c.ok) return refuse(c.why ?? "Face ID didn't match.");
  const saved = await saveWithFaceId(direct.before, clean, c.credentialId ?? "");
  if (!saved) return refuse("Ordering settings changed on another device. Try again.");
  return { ok: true, settings: saved };
}

/** The passkey's id from an answer, for the record and the lookup; empty when it isn't one. */
function idOf(response: unknown): string {
  const id = (response as { id?: unknown } | null)?.id;
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,1024}$/.test(id) ? id : "";
}
/** What the library said went wrong, for the record only (never shown). */
const detail = (e: unknown) => ({ error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });

/** For tests. */
export const resetPasskeys = () => { resetTabs([TAB]); resetKv(); };
