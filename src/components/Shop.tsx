"use client";
import { useNote } from "@/lib/feedback";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { store, type CartLine, type Item, type Store } from "@/lib/client";
import { useList } from "@/lib/app-data";
import { cartTotal, findItems, money, shownAmount, type FindItem } from "@/lib/shop";
import { LOOKING, STEP_WORDS, cartReadWords } from "@/lib/steps";
import { cartRows, heldIds, tiesOf } from "@/lib/stock-rows";
import { CartPlus, FindView, Stepper, useSafewayCart, type Safeway, type SafewayOff } from "./Safeway";
import { Alert, BrandBar, Button, Check, Chip, ConfirmSheet, EmptyState, FloatingAdd, FloatingBar, Group, Held, INPUT_PILL, MoreMenu, Row, Sheet, sameProps, type MoreOption } from "./ui";
import { Icon } from "./icons";
import { ProductSheet, type ProductSeen } from "./Product";
import { AREAS, areaOf, byArea, splitSize } from "@/lib/areas";
import { bigPicture, pictureFor } from "@/lib/product";
import { norm } from "@/lib/words";
// Check out isn't loaded on demand (Nov 19): a tap before it arrived opened the sheet late, and it saved only ~3 KB.
import { CheckoutSheet } from "./Checkout";

// Check out (with ordering and Face ID) loads on its own; App fetches it once the app is showing, so it opens at once.


/**
 * Shop (Sam, Nov 12): one page, grouped by store (Safeway, Trader Joe's, Costco; a store with nothing doesn't show).
 * Within a store, each area is its own card, its name above it (Dec 3, lib/areas.ts). Every row is the same (layout E, Dec 3): a tick, a
 * Safeway row's product picture, the name (Safeway's product without its size, or the household's name) on up to two
 * lines, and one small line under it (size, price, how much is needed, or just the amount). While Safeway can be reached, a Safeway
 * row also has Add (its usual product into the cart), Find (Safeway's choices, in a sheet) or − n + once it's in the
 * cart; Add favorites (Sam, Nov 24: a button, no count) sits left of Shop's ⋯ on the line above the list, and cart things added on Safeway's own site end the
 * group. When Safeway can't be reached (a job the helper didn't pick up), its rows are a plain checklist. One Done
 * shopping (confirmed first) takes what's ticked off in every store. No Clear here (Nov 11): New plan on Meals is the
 * one fresh start, and it empties the list.
 */
export const STORE_NAMES: Record<Store, string> = { safeway: "Safeway", "trader-joes": "Trader Joe's", costco: "Costco" };
const STORES = Object.keys(STORE_NAMES) as Store[];
/** The filter at the top (Sam, Nov 12): every store, or one store's rows only, the same rows either way. */
type Where = "all" | Store;
const WHERE: { value: Where; label: string }[] = [{ value: "all", label: "All" }, ...STORES.map((s) => ({ value: s as Where, label: STORE_NAMES[s] }))];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export type ShopActions = {
  add: (text: string, store?: Store) => Promise<unknown>;
  check: (it: Item, checked: boolean) => void;
  move: (it: Item, store: Store) => void;
  /** Moved to another area of its store on Shop (Dec 3), remembered by its name. */
  area: (it: Item, area: string) => void;
  /** The order went through: `cart` (the list ids in the Safeway cart) comes off the Safeway list as bought. */
  done: (store: Store, cart?: string[]) => Promise<unknown>;
};

/** ⋯ as the phone's own menu: what can be done with one row. Its space stays when there's nothing, so rows line up. */
function More({ name, options, onPick }: { name: string; options: MoreOption[]; onPick: (v: string) => void }) {
  if (!options.some((o) => !o.off)) return <span aria-hidden className="size-9 shrink-0" />;
  return <MoreMenu label={`More for ${name}`} title={name} options={options} onPick={onPick} />;
}

/**
 * The ⋯ choices for a list item: its Safeway product's details (Robin, Nov 29: the whole name, the picture big; the row
 * itself is the tick, so they're here), pick another Safeway product (when there's one to change), or get it somewhere else.
 */
function moreFor(it: Item, inCart: number, canPick: boolean, hasProduct: boolean) {
  return [
    { value: "details", label: "Product details", off: !hasProduct },
    { value: "pick", label: "Pick another", off: !canPick },
    // Another area of its store on Shop (Robin, Dec 3), in its own short sheet (Sam, Dec 3: one choice per area made
    // this menu far too long).
    { value: "area", label: "Change area" },
    ...STORES.map((s) => ({ value: s, label: `Get it at ${STORE_NAMES[s]}`, off: s === it.store || inCart > 0 })),
  ];
}

/**
 * One line above the list: a Check out button with a cart, then a small status line, in place (no price: Sam, Nov 24,
 * "We can drop the dollar amount by cart"; the total is on the Check out sheet). (Show checked moved to the ⋯ by Add,
 * Nov 17: on, what's ticked stays, struck through; off, it's hidden.) The button always reads "Check out" (Sam, Nov 24):
 * its state shows by colour only, and what's going on is said in the status line beside it, the same height, so the
 * line never moves:
 * - something in the cart: orange Check out;
 * - nothing in the cart: Check out greyed, can't be pressed (Nov 21: with no button, Safeway looked not connected);
 * - Safeway signed out on the computer (Nov 16): greyed, "Signed out"; pressing it looks again (Nov 21, Sam:
 *   signed in on the computer, Shop still said Signed out, since nothing tells an open screen);
 * - the computer not answering: greyed, "Not connected"; pressing it looks again, the same way;
 * - signed in on the computer with Pickup not chosen on Safeway (Nov 23: Safeway sent every page home and this said
 *   Signed out): greyed, "Choose Pickup on Safeway"; pressing it looks again, the same way.
 * While the cart is changing or being read (Nov 16, Sam: no checking out while things are in progress), the button is
 * greyed and can't be pressed. Looking again (Nov 23, Sam: a press that found nothing new looked like nothing happened)
 * the status says "Looking…" while the reading runs, and "Still signed out" (and the like) when it ends the same, until
 * the next press or the state changing (`still`). No timer. While Safeway's cart is being read, the helper's step is
 * said in the status (`words`, Nov 23, Sam: "some sort of status message saying what the app is doing").
 */
export type CartButton =
  | { state: "ready"; onCheckOut: () => void; busy?: boolean; words?: string }
  | { state: "empty" }
  | { state: SafewayOff; onLook: () => void; busy?: boolean; still?: boolean; words?: string };
/** Each state's words: in the status line, for screen readers, and after a look again that found it the same. */
const OFF_WORDS: Record<SafewayOff, readonly [string, string, string]> = {
  "signed-out": ["Signed out", "Signed out of Safeway. Check again", "Still signed out"],
  "no-pickup": ["Choose Pickup on Safeway", "Pickup isn't chosen on Safeway. Check again", "Pickup still not chosen"],
  "not-connected": ["Not connected", "Safeway not connected. Check again", "Still not connected"],
};

/** What's going on, in words, rendered in the floating status pill above Check out (never on the button). */
function statusWords(cart: CartButton | null): string {
  const off = cart && cart.state !== "ready" && cart.state !== "empty" ? cart : null;
  return !cart ? "" : cart.state === "ready" ? (cart.busy && cart.words) || ""
    : off ? (off.busy ? off.words || LOOKING : off.still ? OFF_WORDS[off.state][2] : OFF_WORDS[off.state][0]) : "";
}

/**
 * One row (Option 1 + Placement C): unified left text edge across every store, checkmark and ⋯ centered vertically,
 * adaptive row height, and trailing Safeway product photo with docked quantity/+ controls.
 */
function ShopRow({ title, label = title, sub, checked, onTick, onOpen, photo, dock, control, more }: {
  title: string; label?: string; sub?: string; checked?: boolean; onTick?: () => void; onOpen?: () => void; photo?: string; dock?: "corner" | "bottom"; control?: React.ReactNode; more: React.ReactNode;
}) {
  const text = (
    <>
      <span data-row-name className={`line-clamp-2 t-body ${checked ? "text-muted line-through" : ""}`}>{title}</span>
      {sub && <span data-row-sub className="mt-0.5 block truncate t-foot text-muted">{sub}</span>}
    </>
  );
  const thumb = photo && (onOpen
    ? <button type="button" onClick={onOpen} tabIndex={-1} aria-hidden data-row-photo className="block rounded-xl transition active:opacity-60"><RowPhoto src={photo} /></button>
    : <span data-row-photo className="block"><RowPhoto src={photo} /></span>);
  return (
    <div className="flex min-h-[52px] items-center pr-2" data-shop-row>
      {onTick
        ? <button onClick={onTick} role="checkbox" aria-checked={Boolean(checked)} aria-label={label} data-row-tick className="flex shrink-0 items-center self-stretch pl-4 pr-2 active:bg-sunk"><Check on={Boolean(checked)} /></button>
        : <span aria-hidden className="w-12 shrink-0" />}
      <div className="min-w-0 flex-1 py-2.5 pl-1">
        {onOpen
          ? <button type="button" onClick={onOpen} aria-label={`${label}. Details`} data-row-open className="block w-full rounded-md text-left active:bg-sunk">{text}</button>
          : text}
      </div>
      {photo ? (
        <div data-row-media className="isolate ml-2.5 flex w-[80px] shrink-0 flex-col items-center py-2">
          {dock === "corner" && control ? (
            <div className="relative my-0.5">
              {thumb}
              <div className="absolute -bottom-1.5 -right-1.5 z-10">{control}</div>
            </div>
          ) : (
            <>
              {thumb}
              {dock === "bottom" && control && <div className="z-10 -mt-2.5">{control}</div>}
            </>
          )}
        </div>
      ) : control ? (
        <div className="ml-2 shrink-0">{control}</div>
      ) : null}
      <div className="ml-1 shrink-0">{more}</div>
    </div>
  );
}

/**
 * A Safeway product's picture for a row, small: its own picture's address, or else Safeway's picture by its id (as its
 * details do). Kept on the phone once seen (public/sw.js).
 */
const rowPicture = (p: { id: string; image?: string }) => (p.image ? bigPicture(p.image, 138) : pictureFor(p.id, 138));

/** A product's picture on a row; a bag when it won't load. */
function RowPhoto({ src: url }: { src: string }) {
  const [broken, setBroken] = useState("");
  return broken === url
    ? <span className="flex size-[52px] items-center justify-center rounded-xl bg-sunk text-muted"><Icon name="bag" className="size-5" /></span>
    // eslint-disable-next-line @next/next/no-img-element -- Safeway's own picture, shown from Safeway
    : <img src={url} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(url)} className="size-[52px] rounded-xl bg-white object-contain p-1 ring-1 ring-black/5 dark:ring-white/10" />;
}

const pill = "relative flex h-8 shrink-0 items-center rounded-full px-3.5 t-sub font-semibold transition before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-[''] active:scale-95";

/**
 * What a list item's row offers beside its name: − n + (in the cart, or on its way there), Add, Find, Remove (in the cart
 * but out of stock on Safeway: Sam, Dec 2, "remove only"), or nothing.
 */
type Control = "cart" | "wait" | "plus" | "find" | "remove" | "";
/** A tap on a row, handed to Shop: tick, a number for − n +, Add, Find (or Pick another), or Get it at another store. */
type RowTap = { what: "tick" | "plus" | "find" | "details" | "remove" } | { what: "cart" | "wait"; qty: number } | { what: "move"; store: Store } | { what: "area"; area: string };
/** Change area's sheet (Dec 3): the row's thing and the area it's in now. */
type AreaPick = { it: Item; area: string };

/**
 * A list item's row, drawn again only when what it shows changes (a tick redraws its own row, not the list). Everything
 * it gets is plain data and one tap handler that stays the same.
 */
const ShopItemRow = memo(function ShopItemRow({ it, title, sub, photo, area, control, qty, inCart, canPick, hasProduct, onTap }: {
  it: Item; title: string; sub?: string; photo?: string; area: string; control: Control; qty: number; inCart: number; canPick: boolean; hasProduct: boolean; onTap: (it: Item, tap: RowTap) => void;
}) {
  // Her name for it leads what's said for the check, the control and the ⋯ ("Milk, Lucerne 2% Reduced Fat Milk").
  const name = cap(it.item);
  const label = title === name ? name : `${name}, ${title}`;
  const docked = Boolean(photo);
  const dock: "corner" | "bottom" | undefined = !docked ? undefined : control === "plus" ? "corner" : control === "cart" || control === "wait" || control === "remove" ? "bottom" : undefined;
  const c = control === "cart" || control === "wait" ? <Stepper compact docked={docked} qty={qty} name={name} onChange={(q) => onTap(it, { what: control, qty: q })} />
    : control === "plus" ? <CartPlus docked={docked} name={name} onClick={() => onTap(it, { what: "plus" })} />
    : control === "find" ? <button onClick={() => onTap(it, { what: "find" })} aria-label={`Find ${name} at Safeway`} className={`${pill} glass text-accent`}>Find</button>
    : control === "remove" ? <RemoveButton docked={docked} name={name} onClick={() => onTap(it, { what: "remove" })} />
    : null;
  return (
    <ShopRow title={title} label={label} sub={sub} photo={photo} dock={dock} checked={it.checked} onTick={() => onTap(it, { what: "tick" })} onOpen={hasProduct ? () => onTap(it, { what: "details" }) : undefined} control={c}
      more={<More name={name} options={moreFor(it, inCart, canPick, hasProduct)} onPick={(v) => onTap(it, v === "pick" ? { what: "find" } : v === "details" ? { what: "details" } : v === "area" ? { what: "area", area } : { what: "move", store: v as Store })} />} />
  );
}, sameProps);

/** Remove, the one control on a cart thing Safeway is out of (Sam, Dec 2): it asks first, then takes it out. */
function RemoveButton({ name, docked, onClick }: { name: string; docked?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={`Remove ${name} from the cart`}
      className={docked
        ? "relative inline-flex h-7 shrink-0 items-center rounded-full bg-card px-2.5 t-foot font-semibold text-accent shadow-[0_1px_4px_rgba(0,0,0,0.22)] ring-1 ring-line transition active:scale-95 before:absolute before:-inset-y-2 before:inset-x-0 before:content-['']"
        : `${pill} glass text-accent`}>
      Remove
    </button>
  );
}

/** Filter & view sheet for Shop: pick store (with remaining counts) or toggle Show checked. */
function ShopFilterSheet({ where, counts, showGot, checkedCount, onWhere, onToggleGot, onClose }: {
  where: Where; counts: Record<Where, number>; showGot: boolean; checkedCount: number;
  onWhere: (w: Where) => void; onToggleGot: () => void; onClose: () => void;
}) {
  return (
    <Sheet label="Filter Shop" title="View" onClose={onClose}>
      <div className="space-y-5 pb-2">
        <Group header="Store" listRole="radiogroup" listLabel="Store">
          {WHERE.map((w) => (
            <Row
              key={w.value}
              title={w.label}
              value={counts[w.value] > 0 ? String(counts[w.value]) : undefined}
              role="radio"
              checked={where === w.value}
              accessory="check"
              onClick={() => onWhere(w.value)}
            />
          ))}
        </Group>
        <Group header="Checked items">
          <Row
            role="checkbox"
            checked={showGot}
            title="Show checked"
            subtitle={checkedCount > 0 ? `${checkedCount} checked` : undefined}
            accessory="check"
            onClick={onToggleGot}
          />
        </Group>
      </div>
    </Sheet>
  );
}

/** Add to shop sheet: opened from the floating +, closes immediately on submit. */
function ShopAddSheet({ initialStore, onAdd, onClose }: {
  initialStore: "" | Store; onAdd: (text: string, store?: Store) => void; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<"" | Store>(initialStore);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    onAdd(t, picked || undefined);
  };
  return (
    <Sheet label="Add item" title="Add to shop" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 pb-2 pt-1"
        onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); e.target.blur(); } }}>
        <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} placeholder="Item name" aria-label="Add item" enterKeyHint="done" autoFocus
          className={INPUT_PILL} />
        <div data-noswipe role="radiogroup" aria-label="Store for new item" className="flex gap-2 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Chip role="radio" selected={picked === ""} onClick={() => setPicked("")}>Auto</Chip>
          {STORES.map((s) => (
            <Chip key={s} role="radio" selected={picked === s} onClick={() => setPicked(s)}>{STORE_NAMES[s]}</Chip>
          ))}
        </div>
        <Button type="submit" disabled={!text.trim()} className="w-full">Add</Button>
      </form>
    </Sheet>
  );
}

/** The list comes from its store; the Safeway cart and its jobs from SafewayHost (kept across tab taps). */
export function ShopScreen({ act }: { act: ShopActions }) {
  const list = useList();
  const sw = useSafewayCart();
  // The Safeway cart is read as Shop opens (each tab tap opens it fresh); the app also looks as it opens and comes back
  // to the front, on any tab (SafewayHost), within the same minute's rule.
  const { look } = sw;
  useEffect(() => { queueMicrotask(look); }, [look]);
  const [finding, setFinding] = useState<string | null>(null); // the Safeway item whose choices are open, by id
  const [details, setDetails] = useState<ProductSeen | null>(null); // the Safeway product whose details are open
  // Show got (Nov 14): on, ticked things stay, struck through; off, they're hidden. Only the toggle decides; remembered
  // on this phone.
  const [showGot, setShowGotState] = useState(() => store.showGot());
  const setShowGot = (on: boolean) => { setShowGotState(on); store.setShowGot(on); };
  const tickIt = (it: Item, on: boolean) => act.check(it, on);
  const [ordering, setOrdering] = useState(false); // "Ordered?" waiting on its confirm
  const [removing, setRemoving] = useState<{ line: CartLine; item: string } | null>(null); // an out-of-stock cart thing waiting on Remove's confirm, with its row's item
  const [checkingOut, setCheckingOut] = useState(false); // the Check out sheet (Nov 13)
  const [where, setWhere] = useState<Where>("all");
  const [adding, setAdding] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [pickingArea, setPickingArea] = useState<AreaPick | null>(null); // Change area's sheet
  const areas = list?.areas ?? {};
  const { items, toFind, findable, infos } = useMemo(() => {
    const all = list?.items ?? [], staples = list?.staples ?? [];
    const items = all.filter((i) => !(i.check && !i.checked)); // what Stock highlights isn't on the list yet
    // What Find goes through: the Safeway things not got yet.
    const toFind = findItems(all, staples, sw.picks);
    // Every Safeway row's product (ticked ones too, so a ticked row still says what was bought).
    const infos = new Map(findItems(items.filter((i) => i.store === "safeway").map((i) => ({ ...i, checked: false })), staples, sw.picks).map((f) => [f.id, f]));
    return { items, toFind, findable: new Set(toFind.map((f) => f.id)), infos };
  }, [list, sw.picks]);
  // Safeway signed out on the computer (Nov 16, Sam): what Simmer has as the cart may not be right, so it isn't shown
  // and the Safeway rows are a plain checklist until a cart read sees Safeway signed in again.
  // Signed in with Pickup not chosen (Nov 23) is treated the same way: Safeway showed no cart to match.
  const signedOut = sw.loaded && (sw.signedOut || sw.noPickup);
  const live = sw.loaded && !sw.away && !signedOut; // Safeway can be reached: its rows get their controls

  // The cart, with a change on its way counted (taken out: gone at once).
  const { cart, pending } = sw;
  const { lines, total, estimate, count, lineOf, inCartOf, loose } = useMemo(() => {
    const lines = signedOut ? [] : cart.map((l) => ({ ...l, qty: pending[l.productId] ?? l.qty })).filter((l) => l.qty > 0);
    // Each list item's cart line (its first, when there are more) and how many in all, a line whose row was taken off and
    // put back going with the row now there (`tiesOf`, Nov 24 night: the bread showed loose beside its own row); every
    // other line ends the Safeway group.
    const lineOf = new Map<string, CartLine>(), inCartOf = new Map<string, number>();
    for (const [id, ls] of tiesOf(lines, cartRows(items), sw.picks)) { lineOf.set(id, ls[0]); inCartOf.set(id, ls.reduce((n, l) => n + l.qty, 0)); }
    const tied = new Set([...lineOf.values()].map((l) => l.productId));
    return { lines, ...cartTotal(lines), count: lines.reduce((n, l) => n + l.qty, 0), lineOf, inCartOf, loose: lines.filter((l) => !tied.has(l.productId)) };
  }, [cart, pending, signedOut, items, sw.picks]);
  const inCart = (it: Item) => (it.store === "safeway" ? inCartOf.get(it.id) ?? 0 : 0);

  const product = (p: { id: string; name: string; image?: string }) => ({ id: p.id, name: p.name, price: "", image: p.image ?? "" });
  const want = (f: FindItem) => ({ p: product(f.picked!), qty: Math.max(1, f.want), query: f.query, forItem: f });
  const addUsual = (f: FindItem) => { if (f.picked) { const w = want(f); void sw.setQty(w.p, w.qty, w.query, w.forItem); } };
  // Usuals not in the cart yet, for Add favorites: every row shows its count at once; Safeway takes them one after another.
  const usual = toFind.filter((f) => f.picked && !lineOf.has(f.id) && !(pending[f.picked.id] > 0));

  // What the filter shows.
  const here = where === "all" ? items : items.filter((i) => i.store === where);
  /** The rows shown: what's ticked only with Show got on. */
  const visible = showGot ? items : items.filter((i) => !i.checked);

  /** A row's tap: worked out with what's showing now, through one handler that stays the same for the rows. */
  const tap = (it: Item, t: RowTap) => {
    if (t.what === "tick") return tickIt(it, !it.checked);
    if (t.what === "find") return setFinding(it.id);
    if (t.what === "move") return act.move(it, t.store);
    if (t.what === "area") return setPickingArea({ it, area: t.area });
    const f = infos.get(it.id), l = lineOf.get(it.id);
    if (t.what === "details") {
      const seen = l ? { id: l.productId, name: l.name, image: l.image, price: l.price } : f?.picked;
      if (seen) setDetails(seen);
      return;
    }
    if (t.what === "remove") { if (l?.unavailable) setRemoving({ line: l, item: it.item }); return; }
    if (t.what === "cart" && l) void sw.setQty({ id: l.productId, name: l.name, price: l.price, image: l.image }, t.qty, l.item || l.name, null, { alt: l.name, on: "cart" });
    else if (t.what === "wait" && f?.picked) void sw.setQty(product(f.picked), t.qty, f.query, f);
    else if (t.what === "plus" && f) addUsual(f);
  };
  const latestTap = useRef(tap);
  useLayoutEffect(() => { latestTap.current = tap; });
  const onTap = useCallback((it: Item, t: RowTap) => latestTap.current(it, t), []);

  /** A list item's row. */
  const itemRow = (it: Item, area: string) => {
    const n = inCart(it);
    const f = infos.get(it.id);
    const l = lineOf.get(it.id);
    const waiting = f?.picked ? sw.pending[f.picked.id] ?? 0 : 0; // just added, on its way to Safeway
    const amount = shownAmount(it.quantity);
    const need = amount;
    // Safeway's product as the name, whole across the row (layout E, Dec 3: Robin wants to read full product names),
    // its size moved to the small line with the price and how many: "16 oz · $4.49 · Need 2". The details keep the whole
    // name. Out of stock on Safeway (Dec 2): Safeway's words first, in place of how many.
    const product = it.store === "safeway" ? l?.name ?? f?.picked?.name : undefined;
    const { name: shown, size } = product ? splitSize(product) : { name: cap(it.item), size: "" };
    const sub = product && l?.unavailable ? [l.unavailable, size].filter(Boolean).join(" · ")
      : product ? [size, l?.price, need && `Need ${need}`].filter(Boolean).join(" · ") || undefined
      : need ? (it.store === "safeway" ? `Need ${need}` : need) : undefined;
    const seen = l ? { id: l.productId, image: l.image } : f?.picked;
    const photo = it.store === "safeway" && seen ? rowPicture(seen) : undefined;
    let control: Control = "", qty = 0;
    if (it.store === "safeway" && live) {
      if (l?.unavailable) control = "remove";
      else if (l) { control = "cart"; qty = l.qty; }
      else if (f?.picked && waiting > 0) { control = "wait"; qty = waiting; }
      else if (!it.checked && f?.picked) control = "plus";
      else if (!it.checked && findable.has(it.id)) control = "find";
    }
    const canPick = it.store === "safeway" && live && findable.has(it.id) && Boolean(f?.picked || l);
    const hasProduct = it.store === "safeway" && Boolean(l || f?.picked);
    return <ShopItemRow key={it.id} it={it} title={shown} sub={sub} photo={photo} area={area} control={control} qty={qty} inCart={n} canPick={canPick} hasProduct={hasProduct} onTap={onTap} />;
  };

  /** The helper's step while Safeway's cart is read (Nov 23), in words; Looking… before its first step and after its
   * last (Nov 24, Sam: "status messages don't always show": with something in the cart, the line was blank then). */
  const readingWords = sw.reading ? cartReadWords(sw.readingStep) : undefined;
  const changing = Object.keys(pending).length > 0;
  /** The Check out button's look (TopLine): nothing until Safeway's first answer, so it never flashes the wrong one. */
  const cartButton: CartButton | null = !sw.loaded ? null
    : sw.signedOut ? { state: "signed-out", onLook: sw.lookAgain, busy: sw.reading, still: sw.still === "signed-out", words: readingWords }
    : sw.noPickup ? { state: "no-pickup", onLook: sw.lookAgain, busy: sw.reading, still: sw.still === "no-pickup", words: readingWords }
    : sw.away ? { state: "not-connected", onLook: sw.lookAgain, busy: sw.reading, still: sw.still === "not-connected", words: readingWords }
    // Greyed while changes are on their way to the cart, saying so in the helper's own words for it (review, Nov 24: the
    // status line was empty, so it looked broken).
    // With nothing in the cart yet, or its last thing on its way out, too (Sam, Nov 24 night: "didn't always see status":
    // the first bread going in and the last going out showed a bare greyed Check out).
    : count > 0 || changing || sw.reading ? { state: "ready", onCheckOut: () => setCheckingOut(true), busy: sw.reading || changing, words: sw.reading ? readingWords : changing ? STEP_WORDS.add : undefined }
    : { state: "empty" };

  // Feedback's note of Shop (lib/feedback.ts): the store showing, the cart, and the status line's words.
  const status = statusWords(cartButton);
  useNote("state", "Shop", [`showing ${WHERE.find((w) => w.value === where)?.label ?? where}`,
    !cartButton ? "cart not read yet" : cartButton.state === "ready" ? `cart ${count}, ${estimate ? "about " : ""}${money(total)}` : cartButton.state === "empty" ? "cart empty" : `Check out: ${cartButton.state}`,
    status && `status "${status}"`, !live && sw.loaded && "Safeway rows are a plain checklist"].filter(Boolean).join("; "));

  const shown = (where === "all" ? STORES : [where]).filter((s) => visible.some((i) => i.store === s) || (s === "safeway" && loose.length > 0));
  const storeCounts = useMemo(() => {
    const unchecked = items.filter((i) => !i.checked);
    return {
      all: unchecked.length + loose.length,
      safeway: unchecked.filter((i) => i.store === "safeway").length + loose.length,
      "trader-joes": unchecked.filter((i) => i.store === "trader-joes").length,
      costco: unchecked.filter((i) => i.store === "costco").length,
    } satisfies Record<Where, number>;
  }, [items, loose.length]);
  const checkedCount = useMemo(() => items.filter((i) => i.checked).length, [items]);
  const cartForBar = where !== "all" && where !== "safeway" ? null : cartButton;
  const barStatus = statusWords(cartForBar);
  const whereLabel = WHERE.find((w) => w.value === where)?.label ?? "All";
  const filterButton = list && (
    <button
      type="button"
      data-store-filter
      aria-haspopup="dialog"
      aria-label={`Filter: ${whereLabel}${!showGot ? ", checked hidden" : ""}`}
      onClick={() => setFiltering(true)}
      className={`${pill} glass !pl-3 !pr-2.5 gap-1 ${where !== "all" ? "text-accent" : "text-ink"}`}
    >
      <span className="truncate">{whereLabel}</span>
      {!showGot && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" />}
      <Icon name="down" className="size-3.5 shrink-0 opacity-75" strokeWidth={2} />
    </button>
  );
  const coBase = "pointer-events-auto relative flex h-11 shrink-0 items-center gap-1.5 rounded-full pl-3 pr-3.5 transition";
  const coContent = (
    <>
      <Icon name="cart" className="size-5 shrink-0" strokeWidth={2} />
      <span aria-hidden className="flex flex-col text-left text-[11px] font-semibold leading-[1.08] tracking-[-0.01em]">
        <span>Check</span>
        <span>out</span>
      </span>
    </>
  );
  const offBar = cartForBar && cartForBar.state !== "ready" && cartForBar.state !== "empty" ? cartForBar : null;
  const statusClass = "pointer-events-auto max-w-full truncate t-foot font-medium text-muted empty:hidden";
  const statusText = cartForBar && (
    offBar && !offBar.busy ? (
      <button type="button" onClick={offBar.onLook} data-cart-status aria-hidden="true" className={`${statusClass} text-left active:opacity-60`}>
        {barStatus}
      </button>
    ) : (
      <span data-cart-status aria-hidden="true" className={statusClass}>
        {barStatus}
      </span>
    )
  );

  return (
    <div className="space-y-5">
      <BrandBar />
      <h1 className="sr-only">Shop</h1>

      {list && shown.length === 0 && (
        <div className="-mb-2 flex justify-end">{filterButton}</div>
      )}
      {!list ? <Held /> : !here.length && !shown.length ? <EmptyState icon="cart" title={where === "all" ? "Nothing to buy" : `Nothing to buy at ${STORE_NAMES[where]}`} /> : (
        <>
          {!shown.length && <EmptyState icon="cart" title="Everything's got" action={<Button variant="secondary" onClick={() => setShowGot(true)}>Show checked</Button>} />}
          {shown.map((s, idx) => {
            // Under the store's areas (Robin, Dec 3, like AnyList), in the store's order; an area with nothing is hidden.
            const rows = visible.filter((i) => i.store === s).map((it) => { const area = areaOf(s, it.section, areas[norm(it.item)]); return { area, node: itemRow(it, area) }; });
            // Put in the cart on Safeway's own site: in the cart, but not for anything on the list; in its guessed area (Dec 4),
            // else Other.
            if (s === "safeway") rows.push(...loose.map((l) => { const { name, size } = splitSize(l.name); const open = () => setDetails({ id: l.productId, name: l.name, image: l.image, price: l.price }); return { area: areaOf(s, "fresh", areas[norm(l.name)]), node: (
              <ShopRow key={l.productId} title={name} sub={[l.unavailable, size, !l.unavailable && l.price].filter(Boolean).join(" · ") || undefined} photo={rowPicture({ id: l.productId, image: l.image })} dock={live ? "bottom" : undefined} onOpen={open}
                more={<More name={name} options={[{ value: "details", label: "Product details" }]} onPick={open} />}
                control={live && (l.unavailable ? <RemoveButton docked name={name} onClick={() => setRemoving({ line: l, item: l.item })} /> : <Stepper compact docked qty={l.qty} name={name} onChange={(q) => sw.setQty({ id: l.productId, name: l.name, price: l.price, image: l.image }, q, l.item || l.name, null, { alt: l.name, on: "cart" })} />)} />
            ) }; }));
            return (
              // Each area its own card with its name above it, outside it (Sam, Dec 3: "cell groups should be separated by
              // section"); the store's name above its areas, a step larger, so the two never read as the same level.
              <section key={s} data-shop-store={s} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="min-w-0 truncate t-headline text-ink">{STORE_NAMES[s]}</h2>
                  <div className="flex shrink-0 items-center gap-2">
                    {s === "safeway" && live && usual.length > 1 && (
                      <button type="button" onClick={() => void sw.fill(usual.map(want))} className={`${pill} glass !px-3 text-accent`}>Add favorites</button>
                    )}
                    {idx === 0 && filterButton}
                  </div>
                </div>
                {byArea(s, rows, (r) => r.area).map((g) => (
                  <div key={g.area} data-shop-area={g.area} className="space-y-1.5">
                    <h3 className="px-4 t-foot font-semibold text-muted">{g.area}</h3>
                    <div className="sm-rule-full overflow-hidden rounded-[1.375rem] bg-card">{g.rows.map((r) => r.node)}</div>
                  </div>
                ))}
                {s === "safeway" && lines.length > 0 && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => setOrdering(true)}
                      className="relative rounded-full px-3 py-1.5 t-foot font-medium text-muted transition active:bg-sunk active:text-ink before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-['']"
                    >
                      Mark the Safeway cart bought
                    </button>
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}
      {list && (
        <FloatingBar>
          {cartForBar && (
            <>
              {cartForBar.state === "ready" ? (
                <button type="button" onClick={cartForBar.onCheckOut} disabled={cartForBar.busy} aria-label={cartForBar.busy && cartForBar.words ? `Check out. ${cartForBar.words}` : "Check out"}
                  className={`${coBase} ${cartForBar.busy ? "glass text-muted" : "glass-tint text-on-accent active:scale-95"}`}>{coContent}</button>
              ) : cartForBar.state === "empty" ? (
                <button type="button" disabled aria-label="Check out" className={`${coBase} glass text-muted`}>{coContent}</button>
              ) : (
                <button type="button" onClick={cartForBar.onLook} disabled={cartForBar.busy} aria-label={`Check out. ${cartForBar.busy ? "Looking at Safeway" : cartForBar.still ? `${OFF_WORDS[cartForBar.state][2]}. Check again` : OFF_WORDS[cartForBar.state][1]}`}
                  className={`${coBase} ${cartForBar.busy ? "glass text-muted" : "glass text-ink active:scale-95"}`}>{coContent}</button>
              )}
              <div className="flex min-w-0 flex-1 items-center">{statusText}</div>
            </>
          )}
          <div className={cartForBar ? "shrink-0" : "ml-auto shrink-0"}>
            <FloatingAdd label="Add item" lines={["Add", "item"]} onClick={() => setAdding(true)} />
          </div>
        </FloatingBar>
      )}
      {filtering && (
        <ShopFilterSheet
          where={where}
          counts={storeCounts}
          showGot={showGot}
          checkedCount={checkedCount}
          onWhere={(w) => { setWhere(w); setFiltering(false); }}
          onToggleGot={() => { setShowGot(!showGot); setFiltering(false); }}
          onClose={() => setFiltering(false)}
        />
      )}
      {adding && (
        <ShopAddSheet
          initialStore={where === "all" ? "" : where}
          onAdd={(t, s) => { setAdding(false); void act.add(t, s); }}
          onClose={() => setAdding(false)}
        />
      )}
      {finding && findable.has(finding) && (
        <Sheet label="Safeway's choices" note={items.find((i) => i.id === finding)?.item} wide onClose={() => setFinding(null)}>
          <FindSheet sw={sw} items={toFind} id={finding} onId={setFinding} onGot={(id) => { const x = items.find((i) => i.id === id); if (x) tickIt(x, true); }} />
        </Sheet>
      )}
      {details && <ProductSheet p={details} onClose={() => setDetails(null)} />}
      {pickingArea && <AreaSheet pick={pickingArea} onPick={(a) => { setPickingArea(null); if (a !== pickingArea.area) act.area(pickingArea.it, a); }} onClose={() => setPickingArea(null)} />}
      {checkingOut && <CheckoutSheet count={count} total={total} estimate={estimate} onClose={() => { setCheckingOut(false); void sw.refresh(); }} />}
      <ConfirmSheet open={ordering} title="Mark the cart bought?" message="Everything in the cart comes off Shop, as bought." confirm="Mark it bought"
        onConfirm={() => {
          setOrdering(false);
          // Shown at once: the cart and what it was for come off, then Safeway's cart is read again.
          const ids = [...heldIds(sw.cart, list?.items ?? [], sw.picks)];
          sw.forget();
          act.done("safeway", ids).then(() => sw.refresh());
        }} onCancel={() => setOrdering(false)} />
      {/* Remove on a thing Safeway is out of (Sam, Dec 2): asked first; then gone from Shop at once, and the helper takes
          it out of Safeway's cart behind it. Its row forgets the product and shows Find (Sam, Dec 2: "reset so i have
          to find again"). */}
      <ConfirmSheet open={Boolean(removing)} title={`Remove ${removing?.line.name ?? ""}?`} message="Safeway is out of it. It comes out of the Safeway cart." confirm="Remove" danger
        onConfirm={() => {
          const l = removing?.line, item = removing?.item ?? "";
          setRemoving(null);
          if (l) sw.forgetPick(l.productId, item);
          if (l) void sw.setQty({ id: l.productId, name: l.name, price: l.price, image: l.image }, 0, l.item || l.name, null, { alt: l.name, on: "cart" });
        }} onCancel={() => setRemoving(null)} />
      {/* Safeway's problems (a search or a cart change that didn't happen) show over the page, Find's sheet too. */}
      <Alert open={Boolean(sw.problem)} title="That didn't go through" message={sw.problem ?? ""} onClose={() => sw.setProblem(null)} />
    </div>
  );
}

/**
 * Change area (Dec 3): the store's areas in its order, the one it's in now checked; a pick moves it at once and is
 * remembered by its name.
 */
function AreaSheet({ pick, onPick, onClose }: { pick: AreaPick; onPick: (area: string) => void; onClose: () => void }) {
  const name = cap(pick.it.item);
  return (
    <Sheet label="Change area" title={name} note={`${name} at ${STORE_NAMES[pick.it.store]}, in ${pick.area}`} onClose={onClose}>
      <div className="pb-2">
        <Group header={`Area at ${STORE_NAMES[pick.it.store]}`} listRole="radiogroup" listLabel={`Area at ${STORE_NAMES[pick.it.store]}`}>
          {AREAS[pick.it.store].map((a) => <Row key={a} title={a} role="radio" checked={a === pick.area} accessory="check" onClick={() => onPick(a)} />)}
        </Group>
      </div>
    </Sheet>
  );
}

/** Find, in a sheet over Shop: Safeway's choices for one thing at a time, with their pictures. */
function FindSheet({ sw, items, id, onId, onGot }: { sw: Safeway; items: FindItem[]; id: string; onId: (id: string | null) => void; onGot: (id: string) => void }) {
  return (
    <div className="pb-2">
      <FindView store="Safeway" items={items} index={items.findIndex((f) => f.id === id)} sw={sw}
        onIndex={(i) => onId(items[i]?.id ?? null)} onCart={() => onId(null)} onList={() => onId(null)} onGot={onGot} />
    </div>
  );
}
