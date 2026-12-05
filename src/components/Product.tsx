"use client";
// A Safeway product's details, in a sheet (Robin, Nov 29: "I would like to see the entire name of the product and
// would also like to click on the image and see it big so I can read the info. Like what flavor of yogurt"). The whole
// name is the sheet's title and the picture is big under it, both at once; the picture zooms in place (a tap, or two
// fingers) so a label's small print can be read, and Safeway's other pictures of it (the back, the nutrition label) are
// a tap away. Below: price, size, price by the unit, stars, aisle, flavor or type, description, ingredients and nutrition from
// Safeway's page, all in the app (Sam, Dec 1: no link out to Safeway, and no extra notes)
// (lib/product.ts), loaded when the sheet opens and kept, so the next open is instant.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, AuthError, type ProductDetails } from "@/lib/client";
import { bigPicture, pictureFor } from "@/lib/product";
import { stepWords } from "@/lib/steps";
import { Icon } from "./icons";
import { useSafewayCart, type Safeway } from "./Safeway";
import { Button, Group, Sheet } from "./ui";

/** What a row already knows about a product: enough for the name and picture before the details arrive. */
export type ProductSeen = { id: string; name: string; image?: string; price?: string };

// Details read this time the app is open (null: Safeway has none to show), and the reads on their way, so a second
// "More details" shows them at once and two taps never read twice.
const known = new Map<string, ProductDetails | null>();
const reading = new Map<string, Promise<ProductDetails | null>>();

/** Clears per-session product details and in-flight promises on sign-out. */
export function clearProductCache() {
  known.clear();
  reading.clear();
}
/**
 * The details, read only when "More details" is tapped (Sam, Dec 1): kept on the server, else read off Safeway's page by
 * the helper on the computer (Safeway's bot check turns Simmer's server away). Throws when they didn't come.
 */
function read(id: string, run: Safeway["run"], onStep: (step: string | undefined) => void): Promise<ProductDetails | null> {
  let r = reading.get(id);
  if (!r) {
    r = (async () => {
      const k = await api.product(id);
      if (k.kept) return k.product;
      const got = await run("product", { productId: id }, undefined, onStep, true);
      if (!got.ok) throw new Error(got.problem || "not read");
      return (got.result.product as ProductDetails | null | undefined) ?? null;
    })().then((p) => { known.set(id, p); return p; }).finally(() => reading.delete(id));
    reading.set(id, r);
  }
  return r;
}

const ZOOM = 2.5, MOST = 5;

/**
 * The picture, square and as wide as the sheet, zooming in place: a tap zooms in where it was tapped (and back out), two
 * fingers zoom by as much as they spread, and one finger moves about while zoomed. The page itself never zooms (its
 * own pinch is stopped here), and while zoomed the sheet doesn't take the finger as a pull to close.
 */
function ZoomPicture({ src, small, alt }: { src: string; small?: string; alt: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  // Where to keep still as the scale changes: a point of the picture (0–1 across and down) and where it sits in the box.
  const keep = useRef<{ fx: number; fy: number; bx: number; by: number } | null>(null);
  useLayoutEffect(() => {
    const b = box.current, k = keep.current;
    if (!b || !k) return;
    const w = b.clientWidth * scale;
    b.scrollLeft = k.fx * w - k.bx;
    b.scrollTop = k.fy * w - k.by;
  }, [scale]);
  const spot = (clientX: number, clientY: number, s: number) => {
    const b = box.current!, r = b.getBoundingClientRect(), w = b.clientWidth * s;
    const bx = clientX - r.left, by = clientY - r.top;
    return { fx: (b.scrollLeft + bx) / w, fy: (b.scrollTop + by) / w, bx, by };
  };
  const scaleRef = useRef(scale);
  useEffect(() => { scaleRef.current = scale; }, [scale]);
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    let pinch: { d: number; s: number } | null = null;
    const gap = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t: TouchList) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2] as const;
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      pinch = { d: gap(e.touches) || 1, s: scaleRef.current };
    };
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinch) return;
      e.preventDefault(); // the picture zooms, not the page
      const s = Math.min(MOST, Math.max(1, pinch.s * (gap(e.touches) / pinch.d)));
      const [x, y] = mid(e.touches);
      keep.current = spot(x, y, scaleRef.current);
      scaleRef.current = s;
      setScale(s);
    };
    const end = (e: TouchEvent) => { if (e.touches.length < 2) pinch = null; };
    const stopZoom = (e: Event) => e.preventDefault(); // Safari's own pinch on the page
    b.addEventListener("touchstart", start, { passive: true });
    b.addEventListener("touchmove", move, { passive: false });
    b.addEventListener("touchend", end);
    b.addEventListener("touchcancel", end);
    b.addEventListener("gesturestart", stopZoom, { passive: false } as AddEventListenerOptions);
    b.addEventListener("gesturechange", stopZoom, { passive: false } as AddEventListenerOptions);
    return () => {
      b.removeEventListener("touchstart", start);
      b.removeEventListener("touchmove", move);
      b.removeEventListener("touchend", end);
      b.removeEventListener("touchcancel", end);
      b.removeEventListener("gesturestart", stopZoom);
      b.removeEventListener("gesturechange", stopZoom);
    };
  }, []);
  const zoomed = scale > 1.01;
  const tap = (e: React.MouseEvent) => {
    // Zooming in, the tapped point stays under the finger; zooming out, the whole picture is back.
    keep.current = zoomed ? { fx: 0, fy: 0, bx: 0, by: 0 } : spot(e.clientX, e.clientY, scale);
    setScale(zoomed ? 1 : ZOOM);
  };
  const shown = broken ? small || "" : src;
  return (
    <div
      ref={box}
      onClick={tap}
      role="img"
      aria-label={alt}
      data-product-picture
      // Zoomed, the picture keeps the finger (a move, not a pull on the sheet); sideways too.
      {...(zoomed && { "data-noswipe": "" })}
      style={{ touchAction: "pan-x pan-y", overscrollBehavior: "contain" }}
      className={`relative aspect-square w-full rounded-2xl bg-white ${zoomed ? "cursor-zoom-out overflow-auto" : "cursor-zoom-in overflow-hidden"}`}
    >
      <div className="relative" style={{ width: `${scale * 100}%`, aspectRatio: "1 / 1" }}>
        {/* The small picture, already here, until the big one arrives. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- Safeway's own picture, shown from Safeway */}
        {small && !loaded && <img src={small} alt="" referrerPolicy="no-referrer" draggable={false} className="absolute inset-0 size-full object-contain p-3" />}
        {/* eslint-disable-next-line @next/next/no-img-element -- Safeway's own picture, shown from Safeway */}
        {shown && <img src={shown} alt="" referrerPolicy="no-referrer" draggable={false} onLoad={() => setLoaded(true)} onError={() => setBroken(true)}
          className={`absolute inset-0 size-full select-none object-contain ${loaded ? "" : "opacity-0"}`} />}
        {!shown && !small && <span className="absolute inset-0 flex items-center justify-center text-muted"><Icon name="bag" className="size-10" /></span>}
      </div>
    </div>
  );
}

function Nutrition({ n }: { n: NonNullable<ProductDetails["nutrition"]> }) {
  const line = "flex items-baseline justify-between gap-3 px-4 py-2";
  return (
    <Group header="Nutrition">
      {(n.serving || n.servings) && (
        <div className="px-4 py-2.5 t-sub">
          {n.servings && <p>{n.servings} servings</p>}
          {n.serving && <p className="font-semibold">Serving size {n.serving}</p>}
        </div>
      )}
      {n.calories && <div className={`${line} t-headline`}><span>Calories</span><span className="tabular-nums">{n.calories}</span></div>}
      {n.lines.map((l, i) => (
        <div key={i} className={`${line} t-sub`} style={{ paddingLeft: `${1 + l.depth}rem` }}>
          <span className={l.depth ? "" : "font-semibold"}>{l.name}{l.amount && <span className="font-normal"> {l.amount}</span>}</span>
          {l.dv && <span className="shrink-0 tabular-nums text-muted">{l.dv}</span>}
        </div>
      ))}
    </Group>
  );
}

/** The details sheet. `p`: what the row knows; the rest comes from Safeway's page. */
export function ProductSheet({ p, onClose }: { p: ProductSeen; onClose: () => void }) {
  const { run } = useSafewayCart();
  // Opened with what the row knows (the name, the big picture, the price); the rest only on "More details" (Sam, Dec 1).
  const [asked, setAsked] = useState(false);
  const [, setGot] = useState(0); // a read that finished: draw again from `known`
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<string | undefined>(undefined);
  const [pic, setPic] = useState(-1); // which of Safeway's pictures is big (-1: the one the row has)
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const has = known.has(p.id);
  const open = asked && has;
  const d = open ? known.get(p.id) ?? null : null; // nothing more shows until "More details"
  const more = () => {
    setAsked(true); setFailed(false); setStep(undefined);
    if (known.has(p.id)) return;
    read(p.id, run, (s) => { if (live.current) setStep(s); })
      .then(() => { if (live.current) setGot((n) => n + 1); }, (e) => { if (live.current && !(e instanceof AuthError)) setFailed(true); });
  };
  const small = p.image ? bigPicture(p.image, 400) : pictureFor(p.id, 400);
  const pictures = d?.pictures ?? [];
  const big = pic >= 0 && pictures[pic] ? pictureFor(pictures[pic], 1200) : p.image ? bigPicture(p.image) : pictureFor(p.id, 1200);
  const name = d?.name && d.name.length >= p.name.length ? d.name : p.name;
  const facts = [p.price || d?.price, d?.size].filter(Boolean).join(" · ");
  return (
    <Sheet label="Product details" title={name} onClose={onClose}>
      <div className="space-y-5 pb-2" data-product-details>
        <div className="space-y-2">
          <ZoomPicture key={big} src={big} small={pic >= 0 ? pictureFor(pictures[pic], 400) : small} alt={name} />
          {pictures.length > 1 && (
            <div data-noswipe className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="More pictures">
              {pictures.map((name2, i) => {
                const on = pic === i || (pic < 0 && i === 0);
                return (
                  <button key={name2} type="button" onClick={() => setPic(i)} aria-label={`Picture ${i + 1} of ${pictures.length}`} aria-pressed={on}
                    className={`size-16 shrink-0 overflow-hidden rounded-xl bg-white p-1 transition active:scale-95 ${on ? "ring-2 ring-accent" : "ring-1 ring-line"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- Safeway's own picture, shown from Safeway */}
                    <img src={pictureFor(name2, 160)} alt="" referrerPolicy="no-referrer" className="size-full object-contain" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {(facts || d?.unitPrice || d?.rating || d?.aisle || d?.variants.length || d?.tags.length) ? (
          <div className="space-y-2 px-1">
            {facts && <p className="t-headline">{facts}</p>}
            {(d?.unitPrice || d?.rating) && (
              <p className="t-sub text-muted">
                {d.unitPrice}
                {d.unitPrice && d.rating && " · "}
                {d.rating && <span aria-label={`${d.rating.stars} out of 5 stars from ${d.rating.count} shoppers`}><Icon name="star" className="-mt-0.5 inline size-3.5 text-accent" strokeWidth={2} /> {d.rating.stars} ({d.rating.count.toLocaleString("en-US")})</span>}
              </p>
            )}
            {d?.aisle && <p className="t-body"><span className="text-muted">Aisle: </span>{d.aisle}</p>}
            {d?.variants.map((v) => <p key={v.name} className="t-body"><span className="text-muted">{v.name}: </span>{v.value}</p>)}
            {d && d.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {d.tags.map((t) => <span key={t} className="rounded-full bg-sunk px-2.5 py-1 t-foot">{t}</span>)}
              </div>
            )}
          </div>
        ) : null}
        {!asked && <Button variant="secondary" className="w-full" onClick={more}>More details</Button>}
        {asked && !has && !failed && (
          <section className="space-y-1.5">
            <p className="h-5 truncate px-1 t-sub leading-5 text-muted" role="status">{stepWords(step, "Getting the details from Safeway…")}</p>
            <div className="space-y-4 rounded-[1.375rem] bg-card px-4 py-4" aria-hidden>
              {["w-5/6", "w-1/2", "w-2/3", "w-3/4"].map((w) => <div key={w} className={`shimmer h-[15px] rounded-full ${w}`} />)}
            </div>
          </section>
        )}
        {open && d?.sections.map((s) => (
          <Group key={s.title} header={s.title}>
            <p className="whitespace-pre-line px-4 py-3 t-body">{s.text}</p>
          </Group>
        ))}
        {open && d?.nutrition && <Nutrition n={d.nutrition} />}
        {open && !d && <p className="px-1 text-center t-sub text-muted">Safeway has nothing more on this one.</p>}
        {asked && !has && failed && (
          <div className="space-y-3 px-1 text-center">
            <p className="t-sub text-muted">The details didn&rsquo;t come from Safeway.</p>
            <Button variant="secondary" size="md" onClick={more}>Try again</Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
