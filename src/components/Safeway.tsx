"use client";
// Shop's Safeway side: searching Safeway for a list item (Find) and putting products in the Safeway cart.
// Searches and cart changes are jobs done by the Safeway helper in Chrome on a computer (lib/jobs.ts); the panel at
// the computer shows this same screen, so it works the same everywhere. Product pictures are Safeway's own, shown from
// Safeway's addresses (nothing's stored).
import { useNote } from "@/lib/feedback";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, AuthError, errorText, type CartLine, type Job, type JobKind, type Pick } from "@/lib/client";
import { PAGE } from "@/lib/safeway-helper.mjs";
import { addedFor, askOf, goneFromSafeway, goneText, withoutPicks, notTaken, shownAmount, nextAfter, qtyFor, rankResults, type Ask, type FindItem, type Product } from "@/lib/shop";
import { stepWords } from "@/lib/steps";
import { Icon } from "./icons";
import { ProductSheet, type ProductSeen } from "./Product";
import { Button, EmptyState, Group, INPUT_PILL, scrollAppTo } from "./ui";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const NOT_ANSWERING = "Can't reach Safeway right now. Check things off in the store instead.";
/** Plain words for why a job didn't happen. */
function problemText(error: string): string {
  if (error === "not-answering" || error === "stuck") return NOT_ANSWERING;
  if (error === "signed-out") return "Safeway isn't signed in. Sign in to Safeway, then try again.";
  if (error === "no-pickup") return "Pickup isn't chosen on Safeway. Choose Pickup on Safeway, then try again.";
  if (error === "not-found") return "Couldn't find that product on Safeway just now. Try again.";
  if (error === "not-loaded") return "Safeway didn't load. Try again in a minute.";
  return "That didn't go through on Safeway. Try again.";
}

/** The hook is still there (its life's controller set and not stopped). */
const isAlive = (life: React.RefObject<AbortController | null>) => Boolean(life.current && !life.current.signal.aborted);

type JobOutcome = { ok: true; result: Record<string, unknown> } | { ok: false; problem: string; error?: string };
/** One product's number for the cart, as Add favorites sends it. */
export type CartWant = { p: Product; qty: number; query: string; forItem?: { id: string; item: string } | null };
/** Why Safeway can't be shopped from here: signed out, signed in with Pickup not chosen, or the computer not answering. */
export type SafewayOff = "signed-out" | "no-pickup" | "not-connected";

/**
 * Reading Safeway's own cart sends the computer to Safeway's cart page, so opening Shop again within a minute of the last
 * reading (tab taps while shopping) takes Simmer's copy as it is. Signed out or not answering, it always looks again:
 * coming back after signing in on the computer, or after it wakes, should show the cart.
 */
const CART_FRESH = 60_000;
/** How long the app follows one job at most: a backstop only, past every limit Simmer judges a job by (lib/jobs.ts JOB_TIMES). */
const FOLLOW_MOST = 10 * 60_000;

/**
 * The Safeway cart as Simmer knows it, whether the computer's answering, and doing jobs there. Kept by App, so it lasts
 * across tab taps (Add, Find and − n + stay put). Quantities being changed show straight away (`pending`) and settle
 * when Safeway has them.
 */
export function useSafeway() {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  // A job the helper didn't pick up: Shop drops its Safeway controls and the Safeway rows are a plain checklist (Nov 3).
  const [away, setAwayState] = useState(false);
  const gone = useRef(false); // not answering, as the last job or read said
  const setAway = useCallback((v: boolean) => { gone.current = v; setAwayState(v); }, []);
  // Safeway signed out on the computer (Nov 16): Shop greys the cart and hides what's in it, since it may not be right.
  const [signedOut, setSignedOut] = useState(false);
  // Signed in on the computer with Pickup not chosen on Safeway (Nov 23): shown as Shop shows signed out, in its own words.
  const [noPickup, setNoPickup] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState<Record<string, number>>({});
  const [problem, setProblem] = useState<string | null>(null);
  // Safeway's cart page being read (Nov 16, Sam: no checking out while that's going).
  const [reading, setReading] = useState(false);
  // The helper's step in that reading (Nov 23), for Shop's button to say while it goes.
  const [readingStep, setReadingStep] = useState<string | undefined>(undefined);
  // Stopped when the hook goes: nothing more is queued for the computer after that.
  const life = useRef<AbortController | null>(null);
  useEffect(() => { const c = new AbortController(); life.current = c; return () => c.abort(); }, []);
  const out = useRef(false); // signed out, as the last cart read said
  const nop = useRef(false); // Pickup not chosen, as the last cart read said
  /** Why Safeway can't be shopped from here now, as the last answers said (signed out first), or null. */
  const offNow = useCallback((): SafewayOff | null => (out.current ? "signed-out" : nop.current ? "no-pickup" : gone.current ? "not-connected" : null), []);
  // A look again pressed that ended as it began (Nov 23, Sam: the button went grey, then came back the same, as if nothing
  // happened): the state it's still in, until the next press or the state changing. No timer.
  const [still, setStill] = useState<SafewayOff | null>(null);

  // Counts up with each cart read started and each change to the cart shown from a job's answer: a read answering after
  // a newer one, or after a change, is older than what's showing, so it's dropped.
  const cartAt = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++cartAt.current;
    try {
      const r = await api.cart();
      if (mine !== cartAt.current || !isAlive(life)) return;
      out.current = r.signedOut === true;
      nop.current = !out.current && r.noPickup === true;
      setCart(r.cart); setPicks(r.picks); setAway(r.away === true); setSignedOut(out.current); setNoPickup(nop.current); setLoaded(true);
      setStill((s) => (s && s !== offNow() ? null : s));
    } catch (e) { if (!(e instanceof AuthError) && isAlive(life)) setLoaded(true); }
  }, [setAway, offNow]);

  /**
   * Queues a job and follows it. Each answer about it comes once the job's finished, or after about 20 seconds while it's
   * still going (the server waits, Nov 11: no timer in the app). Simmer gives a job up only from what happened (Nov 23):
   * nothing heard from the computer since it was queued, or a job there never reported. While the computer is working
   * on another job, this one waits behind it and the app keeps following. Ten minutes is only a backstop.
   * `onStep` (Nov 23): hears the helper's step each time it changes (the server answers then too, so no timer).
   */
  // `quiet` (review, Dec 1): a details read that isn't answered says so in its own sheet and leaves Shop as it is.
  const run = useCallback(async (kind: JobKind, args: Record<string, unknown>, signal?: AbortSignal, onStep?: (step: string | undefined) => void, quiet = false): Promise<JobOutcome> => {
    if (signal?.aborted || !isAlive(life)) return { ok: false, problem: "" };
    let job: Job;
    try {
      job = (await api.queueJob(kind, args)).job;
    } catch (e) { return { ok: false, problem: e instanceof AuthError ? "" : errorText(e) }; }
    let since = "";
    for (const end = Date.now() + FOLLOW_MOST; Date.now() < end;) {
      if (signal?.aborted) { api.cancelJob(job.id).catch(() => {}); return { ok: false, problem: "" }; }
      try {
        const s = await api.job(job.id, signal, since);
        if (!s.job) return { ok: false, problem: problemText("") };
        if (s.job.status === "done") { setAway(false); return { ok: true, result: s.job.result ?? {} }; }
        if (s.job.status === "failed") {
          const error = String(s.job.result?.error ?? "");
          // The helper didn't pick it up: Safeway works as a checklist for the rest of this visit (no timer watches it).
          if ((error === "not-answering" || error === "stuck") && !quiet) setAway(true);
          return { ok: false, problem: error === "cancelled" ? "" : problemText(error), error };
        }
        if ((s.job.stepAt ?? "") !== since) { since = s.job.stepAt ?? ""; onStep?.(s.job.step); }
      } catch (e) {
        if (signal?.aborted) { api.cancelJob(job.id).catch(() => {}); return { ok: false, problem: "" }; }
        if (e instanceof AuthError) return { ok: false, problem: "" };
        return { ok: false, problem: errorText(e) };
      }
    }
    api.cancelJob(job.id).catch(() => {});
    return { ok: false, problem: NOT_ANSWERING };
  }, [setAway]);

  /**
   * The app opened or came back to the front (on any tab, Nov 23, Sam: "why wait for the shop tab to connect with
   * Safeway?"), or Shop opened: Simmer's copy of the cart, and Safeway's own cart read on the computer (Nov 14: only the
   * helper's panel did, so on the phone the copy went stale: 6 in the cart here, 4 on Safeway). One reading on its way,
   * or one done within CART_FRESH, is enough; signed out, it always looks again. Simmer's copy is asked for once at a
   * time (coming back to the front can say so twice).
   */
  const lastRead = useRef({ busy: false, at: -Infinity });
  const copying = useRef(false);
  const pressedIn = useRef<SafewayOff | null>(null); // the state Look again was pressed in, until its reading ends
  const look = useCallback(() => {
    if (!copying.current) { copying.current = true; void refresh().finally(() => { copying.current = false; }); }
    const r = lastRead.current;
    // Signed out, Pickup not chosen or not answering, it always looks again (Nov 23: Not connected, pressed, looks again too).
    if (r.busy || (!out.current && !nop.current && !gone.current && Date.now() - r.at < CART_FRESH)) return;
    r.busy = true;
    setReading(true);
    setReadingStep(undefined);
    run("cart", {}, life.current?.signal, setReadingStep).then(async (x) => {
      r.busy = false;
      if (x.ok) r.at = Date.now();
      if (!isAlive(life)) return;
      // The helper's last step is over: Simmer's copy is read with Looking… said, not that step (Nov 24).
      setReadingStep(undefined);
      if (x.ok) await refresh();
      // Pressed, and still the same when it ends: said on the button (Shop), until the next press or a change.
      const was = pressedIn.current;
      pressedIn.current = null;
      if (was && was === offNow()) setStill(was);
      setReading(false);
      setReadingStep(undefined);
    });
  }, [run, refresh, offNow]);
  /** Shop's Signed out, Choose Pickup or Not connected pressed: looks again, and says if nothing changed. */
  const lookAgain = useCallback(() => {
    setStill(null);
    pressedIn.current = offNow();
    look();
  }, [look, offNow]);

  /**
   * Remove on a product Safeway is out of (Sam, Dec 2), or an add Safeway didn't show it for: its row loses the product
   * at once and shows Find; the server forgets the pick behind it. A cart read already on its way is older than this, so it's dropped.
   */
  const forgetPick = useCallback((productId: string, item: string) => {
    cartAt.current++;
    setPicks((ps) => withoutPicks(ps, productId, item));
    api.forgetPick(productId, item).catch((e) => { if (!(e instanceof AuthError) && isAlive(life)) setProblem(errorText(e)); });
  }, []);

  /**
   * Sets how many of a product are in the Safeway cart (0 takes it out), for a list item when it's from Find. `query`:
   * the search that brings the product up; `alt`, other words to try; `on: "cart"`, change it on Safeway's cart page
   * first, where it's listed (from Cart, and from Find once it's in the cart: Nov 19, a − from the search page found
   * nothing at 2). The number shows at once (`pending`); taps while a change is on its way to
   * Safeway aren't sent one by one: when it's done, the latest number goes as one change (Nov 11: always responsive,
   * so the buttons never wait, and two changes for one product still never cross). One that fails puts the cart back
   * and says why. Simmer's copy is read once when nothing's left on its way (each answer already has the number).
   */
  // The newest tap for each product with a change on its way (Sam, Nov 24 night: a − then a + on the bread while the −
  // was on its way went as one change for no list item, so the bread came back as a loose line beside its own row): its
  // number and how to find the product, still for the list item any of the taps was for, on the cart page first if any
  // said so.
  const latest = useRef<Record<string, Ask>>({});
  const sending = useRef<Record<string, boolean>>({});
  const queued = useRef<Set<string>>(new Set());
  const removed = useRef<Set<string>>(new Set());
  const busy = useRef(0);
  const settle = useCallback(() => { if (--busy.current === 0) void refresh(); }, [refresh]);
  const setQty = useCallback(async (p: Product, qty: number, query: string, forItem?: { id: string; item: string } | null, how?: { alt?: string; on?: "cart" }) => {
    setProblem(null);
    queued.current.delete(p.id);
    if (qty > 0) removed.current.delete(p.id);
    setPending((x) => ({ ...x, [p.id]: qty }));
    latest.current[p.id] = askOf(latest.current[p.id], { p, qty, query, forItem: forItem ?? null, how });
    if (sending.current[p.id]) return;
    sending.current[p.id] = true;
    busy.current++;
    let ask = latest.current[p.id];
    let r: JobOutcome;
    for (;;) {
      r = await run("setQty", { productId: p.id, qty: ask.qty, query: ask.query, name: p.name, price: p.price, image: p.image, ...(ask.forItem && { itemId: ask.forItem.id, item: ask.forItem.item }), ...ask.how }, life.current?.signal);
      const next = latest.current[p.id];
      if (!r.ok || !isAlive(life) || next.qty === ask.qty) break;
      ask = next;
    }
    const forItemNow = latest.current[p.id]?.forItem ?? ask.forItem;
    sending.current[p.id] = false;
    delete latest.current[p.id];
    if (!isAlive(life)) return;
    setPending((x) => { const { [p.id]: _gone, ...rest } = x; void _gone; return rest; });
    if (r.ok) {
      const now = Number(r.result.qty ?? ask.qty);
      if (now === 0) removed.current.add(p.id);
      else removed.current.delete(p.id);
      cartAt.current++;
      setCart((c) => {
        const at = c.find((l) => l.productId === p.id);
        if (!now) return c.filter((l) => l.productId !== p.id);
        if (at) return c.map((l) => (l.productId === p.id ? { ...l, qty: now, ...(!l.itemId && forItemNow && { itemId: forItemNow.id, item: forItemNow.item }) } : l));
        return [...c, { cart: "safeway", productId: p.id, name: p.name, price: p.price, image: p.image, qty: now, itemId: forItemNow?.id ?? "", item: forItemNow?.item ?? "", updated: "" }];
      });
      if (r.result.reached === false) setProblem(notTaken(r.result, ask.qty));
    } else if (goneFromSafeway(r.error ?? "", ask)) {
      // Safeway didn't show the product (Dec 2): its row forgets it and shows Find, and the alert names it.
      forgetPick(p.id, "");
      setProblem(goneText(p.name));
    } else if (r.problem) setProblem(r.problem);
    settle();
  }, [run, settle, forgetPick]);

  /**
   * The cart as it stands with the changes on their way (a + not answered yet comes in as a line for its list item), for
   * the List taking a thing's line out as it leaves the list (Sam, Nov 24 night): read when asked, so it never redraws.
   */
  const cartNow = useRef(cart);
  const pendingNow = useRef(pending);
  useEffect(() => { cartNow.current = cart; pendingNow.current = pending; }, [cart, pending]);
  const linesNow = useCallback((): CartLine[] => {
    const lines = cartNow.current.map((l) => ({ ...l, qty: pendingNow.current[l.productId] ?? l.qty }));
    for (const [id, a] of Object.entries(latest.current)) {
      if (!lines.some((l) => l.productId === id) && a.qty > 0) lines.push({ cart: "safeway", productId: id, name: a.p.name, price: a.p.price, image: a.p.image, qty: a.qty, itemId: a.forItem?.id ?? "", item: a.forItem?.item ?? "", updated: "" });
    }
    return lines;
  }, []);

  /** Add favorites: every row shows its number at once; Safeway takes them one after another, then the cart is read once. */
  const fill = useCallback(async (wants: CartWant[]) => {
    for (const w of wants) queued.current.add(w.p.id);
    setPending((x) => ({ ...x, ...Object.fromEntries(wants.map((w) => [w.p.id, w.qty])) }));
    busy.current++;
    for (const w of wants) {
      if (!isAlive(life)) return;
      if (!queued.current.has(w.p.id)) continue;
      await setQty(w.p, w.qty, w.query, w.forItem);
    }
    settle();
  }, [setQty, settle]);

  /** The order went through: the cart shows empty at once (the server's answer follows with `refresh`). */
  const forget = useCallback(() => { cartAt.current++; setCart([]); }, []);

  /** How many of a product are in the cart, counting a change on its way. */
  const qtyOf = useCallback(
    (productId: string, fallback = 0) => pending[productId] ?? cart.find((l) => l.productId === productId)?.qty ?? (removed.current.has(productId) ? 0 : fallback),
    [pending, cart],
  );

  return useMemo(
    () => ({ cart, picks, away, signedOut, noPickup, still, loaded, pending, reading, readingStep, problem, setProblem, refresh, look, lookAgain, run, setQty, fill, qtyOf, forget, forgetPick, linesNow }),
    [cart, picks, away, signedOut, noPickup, still, loaded, pending, reading, readingStep, problem, refresh, look, lookAgain, run, setQty, fill, qtyOf, forget, forgetPick, linesNow],
  );
}
export type Safeway = ReturnType<typeof useSafeway>;

const SafewayContext = createContext<Safeway | null>(null);
/**
 * Keeps the Safeway cart for the whole visit (App holds it around every screen), so it lasts across tab taps. Only Shop
 * reads it (`useSafewayCart`), so a cart change redraws Shop, not the app.
 */
export function SafewayHost({ active, children }: { active: boolean; children: ReactNode }) {
  const sw = useSafeway();
  // Looks at Safeway when the app opens (once the passcode's in) and whenever it comes back to the front, on any tab,
  // so Shop already knows when it's opened (Nov 23). No timer: only those moments.
  const { look } = sw;
  useEffect(() => {
    if (!active) return;
    queueMicrotask(look);
    const back = () => { if (document.visibilityState === "visible") look(); };
    document.addEventListener("visibilitychange", back);
    // The helper's panel can stay showing for days: clicking into it counts as coming back.
    window.addEventListener("focus", back);
    return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); };
  }, [active, look]);
  // Feedback's note of Safeway as the app knows it (lib/feedback.ts), on every tab.
  const lines = sw.cart.filter((l) => l.qty > 0);
  useNote("state", "Safeway", !sw.loaded ? "not read yet" : [sw.signedOut ? "signed out" : sw.noPickup ? "Pickup not chosen" : sw.away ? "not connected" : "signed in",
    `cart ${lines.reduce((n, l) => n + l.qty, 0)} (${lines.length} products)`, sw.reading && `reading${sw.readingStep ? ` (${sw.readingStep})` : ""}`,
    Object.keys(sw.pending).length > 0 && `${Object.keys(sw.pending).length} changes on their way`].filter(Boolean).join("; "));
  return <SafewayContext value={sw}>{children}</SafewayContext>;
}
export function useSafewayCart(): Safeway {
  const sw = useContext(SafewayContext);
  if (!sw) throw new Error("useSafewayCart outside SafewayHost");
  return sw;
}

const searchLink = (q: string) => `${PAGE.site}${PAGE.searchPath}${encodeURIComponent(q)}`;
const productLink = (id: string) => `${PAGE.site}${PAGE.productPath.replace("{id}", id)}`;

/** A product's picture from Safeway, or a quiet placeholder. `tile`: a big picture across the top of a product tile once the screen is wide (Find's grid). */
export function ProductImage({ src, small, tile }: { src?: string; small?: boolean; tile?: boolean }) {
  const [broken, setBroken] = useState("");
  const size = `${small ? "size-10 rounded-lg" : "size-14 rounded-xl"}${tile ? " min-[640px]:h-32 min-[640px]:w-full" : ""}`;
  return src && broken !== src
    // eslint-disable-next-line @next/next/no-img-element -- Safeway's own picture, shown from Safeway
    ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(src)} className={`${size} shrink-0 bg-white object-contain p-1`} />
    : <span className={`flex ${size} shrink-0 items-center justify-center bg-sunk text-muted`}><Icon name="bag" className={small ? "size-5" : "size-6"} /></span>;
}

/** A row's + into the Safeway cart (Sam, Nov 17: "Plus on rows. Same button as changing quantities"). */
export function CartPlus({ name, docked, onClick }: { name: string; docked?: boolean; onClick: () => void }) {
  return (
    <button aria-label={`Add ${name} to the cart`} onClick={onClick}
      className={docked
        ? "relative flex size-7 shrink-0 items-center justify-center rounded-full bg-card text-accent shadow-[0_1px_4px_rgba(0,0,0,0.22)] ring-1 ring-line transition active:scale-90 before:absolute before:-left-0.5 before:-top-0.5 before:-right-3.5 before:-bottom-3.5 before:content-['']"
        : "glass relative flex size-8 shrink-0 items-center justify-center rounded-full text-accent transition active:scale-90 before:absolute before:-inset-1.5 before:content-['']"}>
      <Icon name="plus" className={docked ? "size-4" : "size-[18px]"} strokeWidth={docked ? 2.4 : 2} />
    </button>
  );
}

/**
 * − / count / +; − at one takes it out of the cart (a minus, never a trash: Sam, Nov 12). The count changes at once and
 * the buttons never wait (Nov 11: always responsive); quick taps go to Safeway as one change (useSafeway's setQty).
 * `off`: Safeway can't be reached just now, so neither can be pressed (Nov 3).
 */
export function Stepper({ qty, name, off, compact, docked, onChange }: { qty: number; name: string; off?: boolean; compact?: boolean; docked?: boolean; onChange: (n: number) => void }) {
  // `compact`: on a Shop row, beside the name, so the name keeps room. `docked`: floating pill tucked beneath thumbnail.
  const btn = docked
    ? "relative flex size-7 items-center justify-center rounded-full text-accent transition active:scale-90 disabled:opacity-40 disabled:active:scale-100 before:absolute before:-inset-y-2 before:-inset-x-1 before:content-['']"
    : `glass relative before:absolute before:-inset-1.5 before:content-[''] flex ${compact ? "size-8" : "size-9"} items-center justify-center rounded-full text-accent transition active:scale-90 disabled:opacity-40 disabled:active:scale-100`;
  const iconCls = docked ? "size-3.5" : "size-[18px]";
  const sw = docked ? 2.4 : 2;
  return (
    <div className={docked
      ? "inline-flex h-7 shrink-0 items-center rounded-full bg-card px-0.5 shadow-[0_1px_4px_rgba(0,0,0,0.22)] ring-1 ring-line"
      : `flex shrink-0 items-center ${compact ? "gap-1" : "gap-1.5"}`}>
      <button className={btn} disabled={off} aria-label={qty <= 1 ? `Take ${name} out of the cart` : `One less ${name}`} onClick={() => onChange(qty - 1)}>
        <Icon name="minus" className={iconCls} strokeWidth={sw} />
      </button>
      <span className={docked ? "min-w-5 text-center t-foot font-semibold text-ink tabular-nums" : `flex ${compact ? "w-5" : "w-6"} justify-center t-headline tabular-nums`} aria-label={`${qty} in the cart`}>{qty}</span>
      <button className={btn} aria-label={`One more ${name}`} disabled={off || qty >= 24} onClick={() => onChange(qty + 1)}>
        <Icon name="plus" className={iconCls} strokeWidth={sw} />
      </button>
    </div>
  );
}

/**
 * A product's picture and name, as one button that opens its details (Robin, Nov 29: the whole name, the picture big,
 * what flavor it is); the row's own control (Add, − n +, Open) stays beside it and never opens them.
 */
function ProductOpen({ p, sub, onOpen, tile }: { p: { name: string; image?: string }; sub: React.ReactNode; onOpen?: () => void; tile?: boolean }) {
  const inner = (
    <>
      <ProductImage src={p.image} tile={tile} />
      <span className="block min-w-0 flex-1">
        <span className={`block line-clamp-2 t-body${tile ? " min-[640px]:line-clamp-3" : ""}`}>{p.name}</span>
        <span className="mt-0.5 block t-foot text-muted">{sub}</span>
      </span>
    </>
  );
  const cls = `flex min-w-0 flex-1 items-center gap-3 text-left${tile ? " min-[640px]:flex-col min-[640px]:items-stretch min-[640px]:gap-2" : ""}`;
  return onOpen
    ? <button type="button" onClick={onOpen} aria-label={`${p.name}. Details`} data-product-open className={`${cls} rounded-xl transition active:opacity-60`}>{inner}</button>
    : <div className={cls}>{inner}</div>;
}

function ProductRow({ p, sub, control, onOpen }: { p: { name: string; image?: string }; sub: React.ReactNode; control: React.ReactNode; onOpen?: () => void }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <ProductOpen p={p} sub={sub} onOpen={onOpen} />
      {control}
    </div>
  );
}

/**
 * Find's results: a list on a phone; once the screen is wide (the helper's panel dragged wide), tiles filling the width,
 * as many to a row as fit, in reading order. The grid reaches past the app's phone-width column, keeping a gutter.
 */
const GRID = "divide-y divide-line overflow-hidden rounded-[1.375rem] bg-card min-[640px]:grid min-[640px]:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] min-[640px]:gap-3 min-[640px]:divide-y-0 min-[640px]:overflow-visible min-[640px]:rounded-none min-[640px]:bg-transparent";
const TILE = "flex items-center gap-3 px-4 py-3 min-[640px]:flex-col min-[640px]:items-stretch min-[640px]:gap-2 min-[640px]:rounded-[1.375rem] min-[640px]:bg-card min-[640px]:p-3";

function FindProduct({ p, sub, control, onOpen }: { p: { name: string; image?: string }; sub: React.ReactNode; control: React.ReactNode; onOpen?: () => void }) {
  return (
    <div className={TILE}>
      <ProductOpen p={p} sub={sub} onOpen={onOpen} tile />
      <div className="shrink-0 min-[640px]:flex min-[640px]:justify-center">{control}</div>
    </div>
  );
}

/** `by`: which search is loading it, so one stopped (Skip, Back, another search) takes only its own loading away. */
type Search = { query: string; state: "loading" | "done" | "failed"; products: Product[]; signedIn: boolean; by?: number; step?: string };

/**
 * One list item at a time: search Safeway (Simmer's own search first: the remembered product, else the usual one, else
 * the item), the usual first, Add puts one in the cart, − / + after that. Back, where it is ("3 of 8") and Skip or Next
 * float at the bottom of the sheet (Sam, Nov 24: "It needs to float somehow"), always in reach while the results scroll
 * and changing in place; Find never moves on by itself.
 */
export function FindView({ store, items, index, onIndex, sw, onCart, onList, onGot }: {
  /** The online store being shopped, by name. */
  store: string;
  items: FindItem[]; index: number; onIndex: (i: number) => void; sw: Safeway; onCart: () => void; onList: () => void;
  /** Got it some other way (added on Safeway by hand): ticked off the list. */
  onGot: (id: string) => void;
}) {
  const it = items[index] ?? null;
  const [details, setDetails] = useState<ProductSeen | null>(null); // the product whose details are open
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [searches, setSearches] = useState<Record<string, Search>>({});
  const ctl = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const searchesMade = useRef(0);
  const query = it ? typed[it.id] ?? it.query : "";
  const { run, setProblem, refresh } = sw; // each stays the same from render to render
  const search = useCallback(async (q: string, again = false) => {
    if (!q) return;
    ctl.current?.abort();
    const c = new AbortController(), by = ++searchesMade.current;
    ctl.current = c;
    setSearches((s) => (s[q]?.state === "done" && !again ? s : { ...s, [q]: { query: q, state: "loading", products: [], signedIn: true, by } }));
    // The helper's step (Nov 23), said in the loading row while it goes.
    const onStep = (step: string | undefined) => setSearches((s) => (s[q]?.by === by && s[q].state === "loading" ? { ...s, [q]: { ...s[q], step } } : s));
    let r = await run("search", { query: q }, c.signal, onStep);
    // Safeway can say "no results" for a moment while its page is still building (Oct 31: "canned pumpkin" came back
    // empty, then full the next time), so an empty answer is asked once more before it's shown.
    if (r.ok && r.result.noResults === true && !((r.result.products as Product[] | undefined) ?? []).length && !c.signal.aborted) r = await run("search", { query: q }, c.signal, onStep);
    if (c.signal.aborted) {
      // Stopped before it answered: no grey rows left behind, so coming back to it searches again.
      setSearches((s) => { if (s[q]?.by !== by) return s; const { [q]: _gone, ...rest } = s; void _gone; return rest; });
      return;
    }
    const signedIn = !r.ok || r.result.signedIn !== false;
    setSearches((s) => ({ ...s, [q]: r.ok
      ? { query: q, state: "done", products: (r.result.products as Product[]) ?? [], signedIn }
      : { query: q, state: "failed", products: [], signedIn: true } }));
    // A problem shows over the page (Nov 11: no bars); the results place says what's left to do.
    if (!r.ok) setProblem(r.problem || NOT_ANSWERING);
    else if (r.result.noPickup === true) { setProblem(`Pickup isn't chosen on ${store}. Choose Pickup on ${store} to add things.`); void refresh(); }
    else if (!signedIn) { setProblem(`${store} isn't signed in. Sign in to ${store} to add things.`); void refresh(); }
  }, [run, setProblem, refresh, store]);
  // The item showing is searched for when it comes up (once; going back to it shows what was found). Its search words
  // are kept from then on, so a pick saved while it shows doesn't start another search.
  // Only then, and on Search: typing doesn't search (Nov 18: every letter of "lemon juice" went to Safeway, one after
  // another, and the last answered after 22 s).
  const itemId = it?.id ?? "";
  // Coming back to an item whose search was stopped (Skip or Back before it answered) searches again.
  const known = Boolean(searches[query]);
  const shownItem = useRef("");
  useEffect(() => {
    if (!itemId || shownItem.current === itemId) return;
    shownItem.current = itemId;
    queueMicrotask(() => { setTyped((t) => (itemId in t ? t : { ...t, [itemId]: query })); if (!known) search(query); });
  }, [itemId, query, known, search]);
  useEffect(() => () => ctl.current?.abort(), []);
  // Each search's results, in the order first shown.
  const [shown, setShown] = useState<Record<string, string[]>>({});
  const shownKey = `${itemId}|${query}`;
  const firstOrder = (() => {
    const done = searches[query];
    return it && done?.state === "done" ? rankResults(done.products, { picked: it.picked, usual: it.usual, item: it.item, query }).map((r) => r.product.id).join(",") : "";
  })();
  useEffect(() => {
    if (firstOrder) queueMicrotask(() => setShown((m) => (m[shownKey] ? m : { ...m, [shownKey]: firstOrder.split(",") })));
  }, [shownKey, firstOrder]);

  if (!items.length) {
    return <EmptyState icon="bag" title="Nothing to find" action={<Button variant="secondary" onClick={onList}>Back to Shop</Button>} />;
  }
  if (!it) {
    return <EmptyState icon="check" title="That's everything" action={<Button onClick={onCart}>See the cart</Button>} />;
  }
  const s = searches[query];
  // Kept in the order first shown: an Add makes that product the remembered pick, and re-ranking then moved another
  // product under the finger (Nov 3).
  const ranked = s?.state === "done" ? rankResults(s.products, { picked: it.picked, usual: it.usual, item: it.item, query }) : [];
  const order = shown[`${it.id}|${query}`];
  const at = (id: string) => { const i = order?.indexOf(id) ?? -1; return i < 0 ? Infinity : i; };
  const results = order ? [...ranked].sort((a, b) => at(a.product.id) - at(b.product.id)) : ranked;
  const inCartForIt = qtyFor(sw.cart, it.id);
  const last = index === items.length - 1;
  // A new item starts at the top (Nov 18: after Next at the bottom, Robin had to scroll up to see what came next): the
  // sheet's own list, which keeps its place from item to item, else the page.
  const move = (to: number) => {
    ctl.current?.abort(); onIndex(to);
    const list = root.current?.closest<HTMLElement>("[data-sheet-body]");
    if (list) list.scrollTop = 0; else scrollAppTo(0);
  };
  // Where Next goes: the next item still to find (else the cart). In the bar floating at the bottom, which is always
  // there, so it changing after an Add moves nothing under the finger.
  const to = nextAfter(items, sw.cart, index);
  const next = () => (to < 0 ? onCart() : move(to));
  const pill = "inline-flex h-[52px] min-w-0 items-center justify-center gap-1 rounded-full px-5 t-headline transition active:scale-[0.97]";
  return (
    <div ref={root} className="space-y-5">
      <div>
        <h2 className="t-title">{cap(it.item)}</h2>
        <p className="t-sub text-muted">{[it.want > 1 ? `${it.want} wanted` : shownAmount(it.quantity) && `${shownAmount(it.quantity)} on the list`, inCartForIt ? `In the cart · ${inCartForIt}` : ""].filter(Boolean).join(" · ") || "One wanted"}</p>
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const q = query.trim(); if (q) search(q, true); }}>
        <input value={query} onChange={(e) => setTyped((t) => ({ ...t, [it.id]: e.target.value }))} aria-label={`Search ${store}`} placeholder={`Search ${store}`} enterKeyHint="search"
          className={`${INPUT_PILL} min-w-0 flex-1 w-auto`} />
        <Button type="submit" variant="secondary" disabled={!query.trim() || s?.state === "loading"} className="shrink-0 px-5">Search</Button>
      </form>
      {(!s || s.state === "loading") && (
        <section className="space-y-1.5">
          {/* What's being done (Sam, Nov 24: "status messages on item search just below the search box"): one line, part of
              the loading block, so it goes when the results come and moves nothing else. */}
          <p className="h-5 truncate px-5 t-sub leading-5 text-muted" role="status" data-find-step>{stepWords(s?.step, `Looking on ${store}…`)}</p>
          <div className={GRID}>
            {[0, 1, 2].map((k) => (
              <div key={k} className={TILE} aria-hidden>
                <span className="shimmer size-14 shrink-0 rounded-xl min-[640px]:h-32 min-[640px]:w-full" />
                <span className="min-w-0 flex-1 space-y-2"><span className="shimmer block h-3.5 w-3/4 rounded-full" /><span className="shimmer block h-3 w-1/4 rounded-full" /></span>
              </div>
            ))}
          </div>
        </section>
      )}
      {s?.state === "failed" && (
        <>
          <EmptyState icon="search" title="Nothing came back" action={<Button variant="secondary" onClick={() => search(query, true)}>Try again</Button>} />
          {/* Without the computer: the usual product, and Safeway's own search, to add it there; then tick it off here. */}
          <Group header={`Add it on ${store} instead`} footer={`Opens ${store}. Once it's in the cart there, tap Got it.`}>
            {it.picked && (
              <ProductRow p={{ name: it.picked.name, image: it.picked.image }} sub={<span className="font-semibold text-accent">Your favorite</span>} onOpen={() => it.picked && setDetails(it.picked)}
                control={<Button size="md" variant="secondary" href={productLink(it.picked.id)} className="shrink-0">Open</Button>} />
            )}
            <a href={searchLink(query || it.item)} target="_blank" rel="noreferrer" className="flex items-center gap-3 px-4 py-3 active:bg-sunk">
              <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-sunk text-accent"><Icon name="search" className="size-6" /></span>
              <span className="min-w-0 flex-1"><span className="block t-body">Search {store} for &ldquo;{query || it.item}&rdquo;</span></span>
              <Icon name="external" className="size-4 text-muted/70" strokeWidth={2} />
            </a>
          </Group>
        </>
      )}
      {s?.state === "done" && (results.length ? (
        <div className={GRID}>
          {results.map(({ product: p, usual }) => {
            const qty = sw.qtyOf(p.id, p.inCart ? p.qty ?? 1 : 0);
            // For the item showing, unless other words were typed and this is plainly something else.
            const forIt = addedFor(p, it, query);
            return (
              <FindProduct key={p.id} p={p} onOpen={() => setDetails(p)} sub={<>{p.price}{usual && <span className="font-semibold text-accent">{p.price ? " · " : ""}Your favorite</span>}</>}
                control={qty > 0
                  ? <Stepper qty={qty} name={p.name} onChange={(n) => sw.setQty(p, n, query, forIt, { on: "cart" })} />
                  : <Button size="md" variant={usual ? "primary" : "secondary"} className="shrink-0 min-[640px]:w-full" disabled={!s.signedIn} onClick={() => sw.setQty(p, 1, query, forIt)}>Add</Button>} />
            );
          })}
        </div>
      ) : <EmptyState icon="search" title="Nothing came up" />)}
      {/* Floating at the bottom of the sheet (Sam, Nov 24): pinned to the bottom of the list while it scrolls, on the
          top bar's kind of backing (blurred, fading out at its top edge; solid underneath, so nothing shows through the buttons' edge), and in its own place after the last product once scrolled to the end, so it
          never covers one. The sheet rides above the keyboard, so this does too. */}
      <div data-find-bar role="group" aria-label="Find, one item at a time" className="sticky -bottom-4 z-10 -mx-4 !mt-3 px-4 pb-4 pt-3">
        <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-bg backdrop-blur-2xl [mask-image:linear-gradient(to_top,black_80%,transparent)]" />
        <div className="flex items-center gap-2">
          {index > 0
            ? <button type="button" aria-label={`Back to ${cap(items[index - 1].item)}`} onClick={() => move(index - 1)} className={`glass ${pill} w-[52px] shrink-0 px-0 text-accent`}><Icon name="left" className="size-5" strokeWidth={2} /></button>
            : null}
          <p className="shrink-0 px-1 t-foot font-semibold text-muted tabular-nums">{index + 1} of {items.length}</p>
          {inCartForIt
            ? <button type="button" onClick={next} className={`glass-tint ${pill} flex-1 text-on-accent`}><span className="truncate">{to < 0 ? "See the cart" : `Next: ${cap(items[to].item)}`}</span><Icon name="right" className="size-4 shrink-0" strokeWidth={2} /></button>
            : s?.state === "failed"
              ? <>
                <button type="button" onClick={() => { onGot(it.id); if (!last) move(index + 1); }} className={`glass-tint ${pill} flex-1 text-on-accent`}>Got it</button>
                <button type="button" onClick={() => move(index + 1)} className={`glass ${pill} flex-1 text-accent`}>Skip</button>
              </>
              : <button type="button" onClick={() => move(index + 1)} className={`glass ${pill} flex-1 text-accent`}>Skip</button>}
        </div>
      </div>
      {details && <ProductSheet p={details} onClose={() => setDetails(null)} />}
    </div>
  );
}
