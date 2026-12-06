"use client";
import { Component, createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { APP_ICON } from "./app-icon";
import { Icon, type IconName } from "./icons";
import { noteAlert, popupDetail, useNote } from "@/lib/feedback";

// The app's building blocks. Screens use these rather than one-off styles, so every screen looks and behaves the same:
// pills for controls, 22px cards (inset grouped lists), 36px sheets, the t-* type scale, one line-icon set.

const PRESS = "transition active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100";

/**
 * For memo'd rows: the same props, plain data among them compared field by field (a row's item, and what's in it), so a
 * row handed an equal copy (the server's answer to someone else's tap) isn't drawn again. Functions and elements must
 * be the same ones.
 */
export function sameProps<P extends object>(a: P, b: P): boolean {
  return same(a, b, 3);
}
function same(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (!depth || !a || !b || typeof a !== "object" || typeof b !== "object" || "$$typeof" in a || "$$typeof" in b) return false;
  const plain = (x: object) => [Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(x));
  if (Array.isArray(a) !== Array.isArray(b) || !plain(a) || !plain(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth - 1)) return false;
  return true;
}

/** The app's scrolling area (the page itself never scrolls; see globals.css), and moving it. */
export const scroller = () => document.getElementById("scroller");
export function scrollAppTo(top: number, smooth = false) {
  scroller()?.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
}

/** Primary: tinted glass, one per screen. Secondary: clear glass. Plain: accent text. Danger: red alert fill. */
export function Button({ children, onClick, href, disabled, type = "button", variant = "primary", size = "lg", icon, className = "" }: {
  children: ReactNode; onClick?: () => void; href?: string; disabled?: boolean; type?: "button" | "submit";
  variant?: "primary" | "secondary" | "plain" | "danger"; size?: "lg" | "md"; icon?: IconName; className?: string;
}) {
  const look = variant === "primary" ? "glass-tint text-on-accent disabled:shadow-none"
    : variant === "danger" ? "bg-alert text-on-alert"
    : variant === "secondary" ? "glass text-accent" : "text-accent";
  const box = size === "lg" ? "h-[52px] px-6 t-headline" : "h-11 px-4 t-sub font-semibold";
  const cls = `inline-flex items-center justify-center gap-2 rounded-full ${box} ${look} ${PRESS} ${className}`;
  const inner = <>{icon && <Icon name={icon} className="size-5" strokeWidth={2} />}{children}</>;
  return href
    ? <a href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className={cls}>{inner}</a>
    : <button type={type} onClick={onClick} disabled={disabled} className={cls}>{inner}</button>;
}

/** Shared input styles across forms, sheets, and inline editors. */
export const INPUT = "w-full rounded-2xl bg-card px-4 py-3 text-base outline-none ring-accent focus:ring-2";
export const INPUT_PILL = "h-[52px] w-full rounded-full bg-card px-5 text-base outline-none ring-accent focus:ring-2";
export const INPUT_SUNK = "w-full rounded-2xl bg-sunk px-4 py-3 text-base outline-none ring-accent focus:ring-2";

/** A round check, filled when it's got. */
export function Check({ on }: { on: boolean }) {
  return (
    <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-accent bg-accent text-on-accent" : "border-muted/50"}`} aria-hidden>
      {on && <Icon name="check" className="size-4" strokeWidth={2.5} />}
    </span>
  );
}

/** A selectable filter/picker pill with at least a 44px touch target. */
export function Chip({ children, selected, onClick, role, className = "" }: {
  children: ReactNode; selected: boolean; onClick: () => void; role?: "radio"; className?: string;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role ? selected : undefined}
      aria-pressed={role ? undefined : selected}
      onClick={onClick}
      className={`relative h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 t-sub font-semibold transition before:absolute before:-inset-y-1 before:inset-x-0 before:content-[''] active:scale-95 ${
        selected ? "glass-tint text-on-accent" : "bg-sunk text-ink"
      } ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * The add field: a text box with a plain grey + inside its right end, as the other adds (Sam, Nov 17: a big filled + beside it was overkill).
 * The + is always at full colour; an empty field's tap does nothing. Put it in a form whose submit adds.
 */
export function AddField({ value, onChange, placeholder, label, autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder: string; label: string; autoFocus?: boolean;
}) {
  return (
    <span className="relative flex min-w-0 flex-1">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} enterKeyHint="done" autoFocus={autoFocus}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
        className="h-[52px] min-w-0 flex-1 rounded-full bg-card pl-5 pr-14 text-base outline-none ring-accent focus:ring-2" />
      <button type="submit" aria-label="Add"
        className={`absolute right-1 top-1 inline-flex size-11 items-center justify-center rounded-full text-muted active:bg-sunk ${PRESS}`}>
        <Icon name="plus" className="size-6" strokeWidth={2} />
      </button>
    </span>
  );
}

/** The brand: the app icon and "Simmer" in SF Pro Rounded. sm in every screen's top bar; md on the splash and sign-in. */
export function Brand({ size = "sm" }: { size?: "sm" | "md" }) {
  const isDev = process.env.NEXT_PUBLIC_SIMMER_ENV === "dev";
  const s = { sm: ["size-7 rounded-[8px]", "text-[19px]", "gap-2"], md: ["size-20 rounded-[1.4rem]", "text-[36px]", "gap-4 flex-col"] }[size];
  return (
    <span className={`inline-flex items-center ${s[2]}`}>
      <span aria-hidden className={`relative block shrink-0 overflow-hidden ${s[0]} shadow-[0_4px_14px_color-mix(in_srgb,var(--g2)_30%,transparent)] [&>svg]:size-full [&>svg]:block`}>
        <span className="block size-full [&>svg]:size-full [&>svg]:block" dangerouslySetInnerHTML={{ __html: APP_ICON }} />
        {isDev && (
          <span className={`absolute bottom-[5%] right-[5%] rounded-full border border-[#FFD60A] bg-[#140E0C]/92 font-extrabold leading-none text-[#FFD60A] ${size === "md" ? "px-1.5 py-0.5 text-[11px] tracking-wider" : "px-0.5 py-[1px] text-[6px] tracking-tight"}`}>
            DEV
          </span>
        )}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={`font-brand font-extrabold leading-none tracking-[-0.03em] text-ink ${s[1]}`}>Simmer</span>
        {/* Still being tried out (Sam, Nov 10; Beta from Dec 4); Preview/dev deployments show DEV + version stamp so Prod and Dev are unmistakable. */}
        {isDev && size === "sm" ? <DevStamp /> : (
          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wider ${isDev ? "bg-warn-bg text-warn-ink" : "bg-accent/15 text-accent"}`}>
            {isDev ? "Dev" : "Beta"}
          </span>
        )}
      </span>
    </span>
  );
}

/** Release number and build time, shown beside the brand only on Simmer Dev (Pacific time, baked at build). */
function DevStamp() {
  const version = process.env.NEXT_PUBLIC_VERSION || "";
  const when = process.env.NEXT_PUBLIC_BUILT_AT || "";
  return (
    <span className="flex flex-col gap-[1px] whitespace-nowrap text-[10px] font-semibold leading-[1.15] tabular-nums text-muted">
      <span className="inline-flex items-center gap-1">
        <span className="rounded-full bg-warn-bg px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wider text-warn-ink">
          Dev
        </span>
        {version && <span>{version}</span>}
      </span>
      {when && <span>{when}</span>}
    </span>
  );
}

export function Splash() {
  return (
    <div className="flex min-h-[85dvh] animate-[fade_.4s_ease-out] flex-col items-center justify-center gap-4">
      <Brand size="md" />
    </div>
  );
}

/** A round glass button with one icon: back, settings, small actions. */
export function IconButton({ icon, label, onClick, href, tone = "ink" }: { icon: IconName; label: string; onClick?: () => void; href?: string; tone?: "ink" | "accent" }) {
  const cls = `glass flex size-11 shrink-0 items-center justify-center rounded-full ${tone === "accent" ? "text-accent" : "text-ink"} ${PRESS}`;
  return href
    ? <a href={href} aria-label={label} className={cls}><Icon name={icon} strokeWidth={2} /></a>
    : <button type="button" onClick={onClick} aria-label={label} className={cls}><Icon name={icon} strokeWidth={2} /></button>;
}

/**
 * The top of every screen, identical everywhere so nothing jumps between pages: a bar that stays put while the page
 * scrolls, with the Simmer lockup at the left and Settings at the right, then the screen's own name (a recipe's), set
 * 16px under the bar and 16px above the content, with an optional line under it. Tab screens have no title. On screens you drill into, a round back button sits
 * just before the title (swiping right also goes back), so the lockup never moves.
 */
export function TopBar({ title, subtitle, onBack, backLabel = "", trailing }: {
  title: ReactNode; subtitle?: ReactNode; onBack?: () => void;
  /** "Back to Meals": names the screen below (Nov 11, as in every studio app). */
  backLabel?: string; trailing?: ReactNode;
}) {
  return (
    <>
      <BrandBar trailing={trailing} showNewPlan={false} />
      <header className="space-y-1 !mb-4">
        <div className="flex items-center gap-2.5">
          {onBack && <BackButton onBack={onBack} label={backLabel} className="self-start mt-[3px]" />}
          <h1 className="min-w-0 t-large">{title}</h1>
        </div>
        {subtitle && <p className="t-sub text-muted">{subtitle}</p>}
      </header>
    </>
  );
}

/** The round back button at the start of a screen's title; its label names the screen it goes back to. */
function BackButton({ onBack, label, className = "" }: { onBack: () => void; label: string; className?: string }) {
  return (
    <button type="button" onClick={onBack} aria-label={label} className={`glass relative before:absolute before:-inset-1.5 before:content-[''] -ml-1 flex size-9 shrink-0 items-center justify-center rounded-full text-ink transition active:scale-90 ${className}`}>
      <Icon name="left" className="size-[18px]" strokeWidth={2} />
    </button>
  );
}

/** Opens Settings; set by the app so every screen's top bar has the same Settings button at the right. */
export const OpenSettings = createContext<(() => void) | null>(null);
/** Starts a new plan (asks first); set by the app when there's a plan or a list to clear, so every screen's top bar has New plan beside Settings (Sam, Nov 24: "move new plan into the permanent top nav globally"). */
export const StartPlan = createContext<(() => void) | null>(null);

/**
 * Where the top bar sits: held still at the top of the screen while the list under it scrolls and stretches on a pull
 * (Sam, Nov 9), with a space its height left in the page so the content starts below it.
 */
function PinnedBar({ children, className = "", space = "" }: { children: ReactNode; className?: string; space?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(44);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setHeight(el.offsetHeight);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div style={{ height }} className={space}>
      <div ref={box} className="fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.5rem)] z-10 mx-auto w-full max-w-md px-4">
        <div className={`relative ${className}`}>{children}</div>
      </div>
    </div>
  );
}

/**
 * The bar at the top of every screen: the Simmer lockup at the left; at the right, at most one action, then Settings.
 * `below` (Shop's List / Find / Cart switch) is pinned inside the same bar, under one blurred backing (two stacked
 * blurred layers shudder on the iPad).
 */
export function BrandBar({ trailing, below, showNewPlan = true }: { trailing?: ReactNode; below?: ReactNode; showNewPlan?: boolean }) {
  const settings = useContext(OpenSettings);
  const startPlan = useContext(StartPlan);
  return (
    // Content starts 16px under the bar (the screens' own spacing is wider): 8px under a pinned switch plus its 8px.
    <PinnedBar space={below ? "!mb-2" : "!mb-4"}>
      {/* Scroll edge: content passing under the bar blurs and fades, as under iOS bars. With something below the row,
          the backing stays solid behind it and fades only at the very bottom. */}
      <span aria-hidden className={`pointer-events-none absolute -bottom-3 left-[calc(50%-50vw)] w-screen -top-[calc(env(safe-area-inset-top)+0.5rem)] -z-10 bg-bg/70 backdrop-blur-md ${below ? "[mask-image:linear-gradient(to_bottom,black_calc(100%_-_1rem),transparent)]" : "[mask-image:linear-gradient(to_bottom,black_55%,transparent)]"}`} />
      <span aria-hidden className={`pointer-events-none absolute -bottom-3 left-[calc(50%-50vw)] w-screen -top-[calc(env(safe-area-inset-top)+0.5rem)] -z-10 wash opacity-30 ${below ? "[mask-image:linear-gradient(to_bottom,black_calc(100%_-_1rem),transparent)]" : "[mask-image:linear-gradient(to_bottom,black_55%,transparent)]"}`} />
      <div className="flex h-11 items-center justify-between gap-2">
        <Brand />
        <div className="flex gap-2">{trailing}
          {showNewPlan && startPlan && <button type="button" onClick={startPlan} className="glass flex h-11 shrink-0 items-center rounded-full px-4 t-sub font-semibold text-accent transition active:scale-[0.97]">New plan</button>}
          {/* A long press opens Feedback instead (FeedbackHost, Nov 24): the phone's own callout and selection stay off it. */}
          {settings && <button type="button" data-settings onClick={settings} onContextMenu={(e) => e.preventDefault()} aria-label="Settings"
            className={`glass flex size-11 shrink-0 select-none items-center justify-center rounded-full text-ink [-webkit-touch-callout:none] ${PRESS}`}><Icon name="gear" strokeWidth={2} /></button>}</div>
      </div>
      {below && <div className="pb-2 pt-3">{below}</div>}
    </PinnedBar>
  );
}

/** When a list has nothing in it: an icon, a line, a sentence, and optionally one way forward. */
export function EmptyState({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[1.375rem] bg-card px-6 py-10 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-accent/12 text-accent"><Icon name={icon} className="size-7" /></span>
      <p className="t-headline">{title}</p>
      {children && <p className="t-sub text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** An inset grouped list (iOS settings style), with an optional small header and footer. */
export function Group({ header, footer, children, aside, inset, listRole, listLabel }: { header?: ReactNode; footer?: ReactNode; children: ReactNode; aside?: ReactNode; inset?: boolean | "check"; listRole?: "radiogroup"; listLabel?: string }) {
  const divider = inset === "check" ? "sm-inset-check" : inset ? "sm-inset-list" : "divide-y divide-line [&>*]:border-line";
  return (
    <section className="space-y-1.5">
      {(header || aside) && (
        <div className="flex items-center justify-between px-4">
          <h2 className="t-foot font-semibold text-muted">{header}</h2>
          {aside}
        </div>
      )}
      <div role={listRole} aria-label={listLabel} className={`overflow-hidden rounded-[1.375rem] bg-card ${divider}`}>{children}</div>
      {footer && <p className="px-4 t-foot text-muted">{footer}</p>}
    </section>
  );
}

/** A tinted round badge holding an icon, used at the start of rows and cards. */
export function IconBadge({ icon, size = "md" }: { icon: IconName; size?: "md" | "lg" }) {
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-full bg-accent/12 text-accent ${size === "lg" ? "size-11" : "size-9"}`}>
      <Icon name={icon} className={size === "lg" ? "size-[22px]" : "size-5"} />
    </span>
  );
}

/** One row of a Group. With onClick or href it's a button; accessory "chevron" for drill-in, "check" for a picked choice. */
export function Row({ icon, lead, title, subtitle, value, accessory, onClick, href, role, checked, disabled }: {
  icon?: IconName; lead?: ReactNode; title: ReactNode; subtitle?: ReactNode; value?: ReactNode;
  accessory?: "chevron" | "check" | "external" | ReactNode; onClick?: () => void; href?: string;
  role?: "radio" | "checkbox"; checked?: boolean;
  /** Shown but not tappable (Add a meal: a recipe already planned this week). */
  disabled?: boolean;
}) {
  const inner = (
    <>
      {icon ? <IconBadge icon={icon} /> : lead && <span className="flex size-9 shrink-0 items-center justify-center">{lead}</span>}
      <span className="min-w-0 flex-1">
        <span className="block t-body">{title}</span>
        {subtitle && <span className="mt-0.5 block t-foot text-muted">{subtitle}</span>}
      </span>
      {/* A value on a row you can tap reads as the action ("Directions", "Try again"); otherwise it's information. */}
      {/* At most a little over half the row, cut short with "…" (Nov 14: a long store address ran over "Pickup store"). */}
      {value && <span className={`min-w-0 max-w-[55%] shrink-0 truncate text-right t-sub ${(href || onClick) && accessory !== "chevron" ? "text-accent" : "text-muted"}`}>{value}</span>}
      {accessory === "chevron" ? <Icon name="right" className="size-4 text-muted/70" strokeWidth={2} />
        : accessory === "external" ? <Icon name="external" className="size-4 text-muted/70" strokeWidth={2} />
        : accessory === "check" ? <Icon name="check" className={`size-5 text-accent ${checked ? "" : "invisible"}`} strokeWidth={2.2} />
        : accessory}
    </>
  );
  const cls = "flex w-full items-center gap-3 px-4 py-3 text-left";
  if (href) return <a href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer" className={`${cls} active:bg-sunk`}>{inner}</a>;
  if (disabled) return <button type="button" disabled className={`${cls} opacity-55`}>{inner}</button>;
  if (onClick) return <button type="button" onClick={onClick} role={role} aria-checked={role ? Boolean(checked) : undefined} className={`${cls} active:bg-sunk`}>{inner}</button>;
  return <div className={cls}>{inner}</div>;
}

type ModalEntry = {
  priority: number;
  dismiss: RefObject<() => void>;
  container: RefObject<HTMLElement | null>;
  keyboardUsed: boolean;
};
const modalStack: ModalEntry[] = [];
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function topModal(): ModalEntry | undefined {
  let top: ModalEntry | undefined;
  for (const entry of modalStack) if (!top || entry.priority >= top.priority) top = entry;
  return top;
}

function onModalKeyDown(e: KeyboardEvent) {
  const top = topModal();
  if (!top) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    top.dismiss.current();
    return;
  }
  if (e.key !== "Tab") return;
  const root = top.container.current;
  if (!root) return;
  top.keyboardUsed = true;
  const els = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if (el.tabIndex < 0) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
  if (els.length === 0) { e.preventDefault(); return; }
  const first = els[0], last = els[els.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (!active || !root.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

/** Priority-ordered modal stack for top-only Escape, Tab focus trapping, background inert, and keyboard focus restoration. */
function useModal(priority: number, dismiss: RefObject<() => void>, container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const wasKeyboard = Boolean(prev?.matches?.(":focus-visible"));
    const entry: ModalEntry = { priority, dismiss, container, keyboardUsed: false };
    if (modalStack.length === 0) {
      document.addEventListener("keydown", onModalKeyDown, true);
      scroller()?.setAttribute("inert", "");
    }
    modalStack.push(entry);
    return () => {
      const idx = modalStack.indexOf(entry);
      if (idx >= 0) modalStack.splice(idx, 1);
      if (modalStack.length === 0) {
        document.removeEventListener("keydown", onModalKeyDown, true);
        scroller()?.removeAttribute("inert");
      }
      if ((wasKeyboard || entry.keyboardUsed) && prev?.isConnected) prev.focus({ preventScroll: true });
    };
  }, [priority, dismiss, container]);
}

/**
 * A pop-up in the middle of the screen, over a dimmed page (Nov 17, Sam: confirms and problems as a pop-up, the same in
 * every studio app): a headline, a muted line, then its buttons. Drawn by the app, so its buttons say what they do and a
 * removal is red; the phone's own pop-up can only say OK and Cancel. Tapping outside or Escape is the way out.
 */
export function Dialog({ title, message, children, onDismiss, above, clear, alert, private: hidden }: {
  title: string; message?: ReactNode; children: ReactNode; onDismiss: () => void;
  // Feedback notes only the title (Nov 24): for ordering's pop-ups, whose lines name the store, card, limit or a code.
  private?: boolean;
  above?: boolean; // over everything, sheets and other pop-ups too (Feedback, Nov 24)
  // Nothing faded behind it, so what's open stays in view (Sam, Nov 24: Feedback); a hairline and shadow set it apart.
  // Taps outside still stop at an invisible layer, and do nothing: only its own buttons close it.
  clear?: boolean;
  alert?: boolean;
}) {
  useNote("popup", title, popupDetail(message, hidden));
  // A pop-up with a field (Feedback) stays in the part of the screen the keyboard leaves, centred there.
  const card = useRef<HTMLDivElement>(null);
  const view = useTypingView(card);
  const dismiss = useRef(onDismiss);
  useEffect(() => { dismiss.current = onDismiss; });
  useModal(above ? 60 : 50, dismiss, card);
  return createPortal(
    <div style={view ? { top: view.top, height: view.height, bottom: "auto" } : undefined} className={`fixed inset-0 ${above ? "z-[60]" : "z-50"} flex items-center justify-center px-6 ${clear ? "" : "bg-black/40 backdrop-blur-[2px] sm-dialog-dim"}`} onClick={(e) => { if (!clear && e.target === e.currentTarget) onDismiss(); }}>
      <div ref={card} role="dialog" aria-modal="true" aria-label={title}
        className={`sm-dialog w-full max-w-[20rem] space-y-4 rounded-[1.5rem] bg-card p-5 text-center shadow-2xl ${clear ? "border border-line" : ""}`}>
        <div className="space-y-1.5">
          <h2 className="t-headline">{title}</h2>
          {message && <p role={alert ? "alert" : undefined} className="whitespace-pre-line t-sub text-muted">{message}</p>}
        </div>
        <div className="space-y-2">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * A problem, shown over the page (never a bar that pushes it down): a short headline, the reason, OK. The same in every
 * studio app, so it can be copied across.
 */
export function Alert({ open, title, message, onClose, onRetry, private: hidden }: {
  open: boolean; title: string; message: ReactNode; onClose: () => void; onRetry?: () => void;
  /** Feedback keeps only its title (ordering's alerts can carry a new device's approval code or the limit). */
  private?: boolean;
}) {
  // The last few alerts go with any feedback (Nov 24).
  useEffect(() => { if (open) noteAlert(title, message, hidden); }, [open, title, message, hidden]);
  if (!open || typeof document === "undefined") return null;
  return (
    <Dialog alert title={title} message={message} onDismiss={onClose} private={hidden}>
      {onRetry && <Button className="w-full" onClick={onRetry}>Try again</Button>}
      <Button variant={onRetry ? "secondary" : undefined} className="w-full" onClick={onClose}>OK</Button>
    </Dialog>
  );
}

/**
 * Sheets drawn inside this that fail (a part of the app that didn't load) are closed by `onError`, which says so in the
 * alert, instead of the whole page giving way to an error screen.
 */
export class Contained extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) {
    console.error("a sheet failed", e);
    this.props.onError(); // closes the sheets, so the next draw has nothing that fails
    this.setState({ failed: false });
  }
  render() { return this.state.failed ? null : this.props.children; }
}

/**
 * Asks before something risky: a headline, one muted line, the action as a full-width button, then Cancel. The same in
 * every studio app, so it can be copied across. danger: the action takes something away (red).
 */
export function ConfirmSheet({ open, title, message, confirm, onConfirm, onCancel, danger, private: hidden }: {
  open: boolean; title: string; message?: ReactNode; confirm: string; onConfirm: () => void; onCancel: () => void; danger?: boolean;
  /** Feedback notes only its title (ordering's confirms: the store, card, limit or a code stay out). */
  private?: boolean;
}) {
  if (!open || typeof document === "undefined") return null;
  return (
    <Dialog title={title} message={message} onDismiss={onCancel} private={hidden}>
      <Button variant={danger ? "danger" : "primary"} className="w-full" onClick={onConfirm}>{confirm}</Button>
      <Button variant="secondary" className="w-full" onClick={onCancel}>Cancel</Button>
    </Dialog>
  );
}

/**
 * Still loading, the first time (nothing saved here yet): grey rows in the shape of a list, with Head Out's shimmer, the
 * same in every app. No words, no spinner.
 */
export function Held({ groups = [4, 3], label = "Loading", words }: { groups?: number[]; label?: string; words?: string }) {
  // `words` (Nov 23): what's being done, said in the first heading's place (one line, the same height whatever it says),
  // as the helper's steps come in.
  return (
    <div className="space-y-6" role="status" aria-label={words || label}>
      {groups.map((rows, i) => (
        <section key={i} className="space-y-1.5">
          {i === 0 && words !== undefined
            ? <p className="ml-4 h-5 truncate t-sub leading-5 text-muted" aria-hidden>{words}</p>
            : <div className="shimmer ml-4 h-3 w-20 rounded-full" />}
          <div className="space-y-4 rounded-[1.375rem] bg-card px-4 py-4">
            {Array.from({ length: rows }, (_, n) => (
              <div key={n} className={`shimmer h-[15px] rounded-full ${n % 3 === 1 ? "w-1/2" : n % 3 === 2 ? "w-2/3" : "w-5/6"}`} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Pick one, iOS-style. */
export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    // Sized to the words, so "Trader Joe's" and "Costco" don't run together on a narrow phone (320 px, Nov 3).
    <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-full bg-sunk p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`relative min-w-0 flex-auto truncate whitespace-nowrap rounded-full px-1.5 py-2 t-sub font-medium transition before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-[''] ${value === o.value ? "glass text-ink" : "text-muted"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** One tab in the floating tab bar (as in current iOS: the tabs in one glass capsule). */
export type TabDef<T extends string> = { id: T; label: string; icon: IconName; dot?: boolean };
/** The tabs at the bottom of every screen once signed in, the one you're in lit. */
export function TabBar<T extends string>({ tabs, active, onTab }: { tabs: TabDef<T>[]; active: T | null; onTab: (t: T) => void }) {
  return (
    <nav aria-label="Main" className="pointer-events-none fixed inset-x-0 bottom-0 z-10 px-5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <span aria-hidden className="absolute inset-x-0 -top-6 bottom-0 -z-10 bg-bg/60 backdrop-blur-md [mask-image:linear-gradient(to_top,black_50%,transparent)]" />
      <div className="glass pointer-events-auto mx-auto flex h-[58px] max-w-md gap-1 rounded-full p-1">
        {tabs.map(({ id, label, icon, dot }) => (
          <button
            key={id}
            type="button"
            onClick={() => onTab(id)}
            aria-current={active === id ? "page" : undefined}
            aria-label={dot ? `${label}, new` : undefined}
            className={`relative flex flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 t-cap font-medium transition active:scale-95 ${active === id ? "bg-accent/12 text-accent" : "text-muted"}`}
          >
            <Icon name={icon} className="size-6" />
            {label}
            {dot && <span className="absolute right-[calc(50%-18px)] top-1.5 size-2 rounded-full bg-alert ring-2 ring-card" aria-hidden />}
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Floating tab-specific action bar anchored directly above TabBar. */
export function FloatingBar({ children }: { children: ReactNode }) {
  return (
    <div data-floating-bar className="pointer-events-none fixed inset-x-0 bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+58px+10px)] z-10 px-5">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-4 -top-5 -z-10 bg-bg/65 backdrop-blur-sm [mask-image:linear-gradient(to_top,black_45%,transparent)]" />
      <div className="mx-auto flex w-full max-w-md items-center gap-2 px-1">{children}</div>
    </div>
  );
}

/** Width class matching one column of TabBar's 4-tab capsule (`flex-1` + `gap-1`). */
export const FLOATING_PILL_W = "w-[calc((100%-0.75rem)/4)]";

/** Shared bottom-right Liquid Glass tab-column-aligned 44px-tall icon pill matching TabBar's aesthetic. */
export function FloatingAdd({ label, onClick, className = "" }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`glass pointer-events-auto flex h-11 ${FLOATING_PILL_W} shrink-0 items-center justify-center rounded-full text-accent ${PRESS} ${className}`}
    >
      <Icon name="plus" className="size-6" strokeWidth={2.2} />
    </button>
  );
}

/** How far the on-screen keyboard covers the page, from the visual viewport (0 when it's down). */
const KEYBOARD_PX = 120; // smaller gaps are the toolbar or the scroll bounce, not a keyboard
/**
 * While someone types in this sheet with the keyboard up: the part of the screen they can see (its top and height).
 * Safari lets the page slide under the keyboard; a sheet pinned to this box stays put above it (Nov 10).
 */
function useTypingView(own: RefObject<HTMLElement | null>) {
  const [view, setView] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const el = document.activeElement;
      const typing = (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && Boolean(own.current?.contains(el));
      const gap = Math.round(window.innerHeight - vv.height - vv.offsetTop);
      const next = typing && gap > KEYBOARD_PX ? { top: Math.round(vv.offsetTop), height: Math.round(vv.height) } : null;
      // The same box again (scrolling fires often) keeps the old one, so the sheet doesn't redraw for nothing.
      setView((v) => (v?.top === next?.top && v?.height === next?.height ? v : next));
    };
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener("focusin", update);
    window.addEventListener("focusout", update);
    return () => {
      vv.removeEventListener("resize", update); vv.removeEventListener("scroll", update);
      window.removeEventListener("focusin", update); window.removeEventListener("focusout", update);
    };
  }, [own]);
  return view;
}

type Gesture = { x: number; y: number; t: number; axis: "x" | "y" | null; ok: boolean };
const SWIPE_PX = 70; // how far a horizontal swipe must travel
const CLOSE_PX = 110; // how far a sheet must be pulled down to close

/** Elements that scroll sideways or take typing keep their own touches. */
const ownsTouch = (el: EventTarget | null) => el instanceof Element && Boolean(el.closest("[data-noswipe], input, textarea, select"));

/**
 * Sideways swipes on the whole screen: the content follows the finger, and a long enough swipe right calls onRight
 * ("back"). Vertical scrolling is untouched.
 */
export function useSwipe(target: React.RefObject<HTMLElement | null>, handlers: { onRight?: () => void }) {
  const h = useRef(handlers);
  useEffect(() => { h.current = handlers; });
  const enabled = Boolean(handlers.onRight);
  useEffect(() => {
    if (!enabled) return;
    let g: Gesture | null = null;
    const el = () => target.current;
    const reset = (animate: boolean) => {
      const e = el();
      if (!e) return;
      e.style.transition = animate ? "transform .2s ease-out" : "";
      e.style.transform = "";
    };
    const start = (ev: TouchEvent) => {
      // A sheet handles its own swipes; the screen behind it shouldn't go back too.
      if (ev.touches.length !== 1 || ownsTouch(ev.target) || (ev.target instanceof Element && ev.target.closest('[role="dialog"]'))) { if (g) reset(true); g = null; return; }
      const t = ev.touches[0];
      g = { x: t.clientX, y: t.clientY, t: Date.now(), axis: null, ok: true };
    };
    const move = (ev: TouchEvent) => {
      if (!g) return;
      const t = ev.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (!g.axis && Math.hypot(dx, dy) > 10) g.axis = Math.abs(dx) > Math.abs(dy) * 1.3 ? "x" : "y";
      if (g.axis !== "x") return;
      const allowed = dx > 0 && h.current.onRight;
      const e = el();
      if (e) { e.style.transition = ""; e.style.transform = `translateX(${allowed ? dx * 0.6 : dx * 0.1}px)`; }
    };
    const end = (ev: TouchEvent) => {
      if (!g || g.axis !== "x") { g = null; return; }
      const dx = ev.changedTouches[0].clientX - g.x;
      const fast = Math.abs(dx) > 40 && Date.now() - g.t < 250;
      g = null;
      if (dx > SWIPE_PX || (fast && dx > 0)) {
        h.current.onRight?.();
        requestAnimationFrame(() => reset(false));
      } else {
        reset(true);
      }
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    const cancel = () => { g = null; reset(true); };
    window.addEventListener("touchcancel", cancel);
    return () => {
      reset(false);
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", cancel);
    };
  }, [enabled, target]);
}

/**
 * A sheet that slides up over the current screen, like an iOS sheet: one grabber, no close button. Close it by pulling it down
 * (from the grabber, or anywhere once its content is scrolled to the top), tapping the dimmed area, or pressing Escape.
 */
let openSheets = 0; // sheets open right now (see Sheet: the page behind stays still while any is)
export function Sheet({ children, onClose, label, title, footer, wide, tall, hideClose, note }: {
  children: ReactNode; onClose: () => void; label: string; footer?: ReactNode;
  wide?: boolean; // on a wide screen, as wide as the screen allows (Safeway's choices show as a grid)
  tall?: boolean; // full height whatever it holds: a search keeps its box in one place while the results change
  hideClose?: boolean; // action sheets dismiss by bottom Cancel, backdrop tap, swipe down, or Escape
  title?: ReactNode; // a centered heading under the grabber, for picker sheets
  note?: string; // what it shows, in one line, for feedback (lib/feedback.ts); a written title is used when there's none
}) {
  useNote("sheet", label, note ?? (typeof title === "string" && title !== label ? title : ""));
  // Once per open: re-running on every new onClose would save "hidden" as the value to restore.
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useModal(20, close, panel);
  // A sheet with a text field rides above the keyboard, like the tab bar; only the sheet being typed in, so one open on
  // top of another leaves the one behind where it is.
  const view = useTypingView(panel); // typing in this sheet with the keyboard up
  const root = useRef<HTMLDivElement>(null);
  // The page behind never moves while a sheet is up: a drag outside the sheet's own list does nothing.
  useEffect(() => {
    const r = root.current;
    if (!r) return;
    const stop = (ev: TouchEvent) => { if (!(ev.target instanceof Node && body.current?.contains(ev.target))) ev.preventDefault(); };
    r.addEventListener("touchmove", stop, { passive: false });
    return () => r.removeEventListener("touchmove", stop);
  }, []);
  useEffect(() => {
    // The list behind shouldn't scroll while any sheet is open; counted, so sheets that close in another order than they
    // opened (an alert over the picker) never leave the page locked (Nov 11: Stock and Lists stopped scrolling).
    const behind = scroller();
    if (behind && openSheets++ === 0) behind.style.overflow = "hidden";
    return () => { if (behind && --openSheets === 0) behind.style.overflow = ""; };
  }, []);
  useEffect(() => {
    const p = panel.current;
    if (!p) return;
    let g: (Gesture & { fromTop: boolean }) | null = null;
    let closing = false;
    const set = (tf: string, animate: boolean) => { p.style.transition = animate ? "transform .22s cubic-bezier(.2,.8,.2,1)" : ""; p.style.transform = tf; };
    // Pulled far enough: it slides off, and closes once it's gone (Nov 19: on the slide's own end, not a guessed timer).
    const gone = (ev: TransitionEvent) => {
      if (ev.target !== p || ev.propertyName !== "transform") return;
      p.removeEventListener("transitionend", gone);
      p.removeEventListener("transitioncancel", gone);
      close.current();
    };
    const start = (ev: TouchEvent) => {
      if (ev.touches.length !== 1 || closing) return;
      const t = ev.touches[0];
      // A pull only counts as "close" when the content can't scroll up any further.
      // Never while typing: with the keyboard up a pull moved the whole sheet about (Nov 10); close it with the button.
      const active = document.activeElement;
      const typing = (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && p.contains(active);
      const fromTop = !typing && ((body.current?.scrollTop ?? 0) <= 0 || (ev.target instanceof Element && Boolean(ev.target.closest("[data-handle]"))));
      g = { x: t.clientX, y: t.clientY, t: Date.now(), axis: null, ok: !ownsTouch(ev.target), fromTop };
    };
    const move = (ev: TouchEvent) => {
      if (!g || !g.ok) return;
      const t = ev.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (!g.axis && Math.hypot(dx, dy) > 10) g.axis = Math.abs(dx) > Math.abs(dy) * 1.3 ? "x" : "y";
      if (g.axis === "y" && g.fromTop && dy > 0) {
        ev.preventDefault(); // pull the sheet, not the page
        set(`translateY(${dy}px)`, false);
      }
    };
    const end = (ev: TouchEvent) => {
      if (!g) return;
      const dy = ev.changedTouches[0].clientY - g.y;
      const fast = Date.now() - g.t < 250;
      const gesture = g;
      g = null;
      if (gesture.axis === "y" && gesture.fromTop && (dy > CLOSE_PX || (fast && dy > 50))) {
        closing = true;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          close.current();
          return;
        }
        p.addEventListener("transitionend", gone);
        p.addEventListener("transitioncancel", gone);
        set("translateY(100%)", true);
        if (parseFloat(getComputedStyle(p).transitionDuration) === 0) {
          p.removeEventListener("transitionend", gone);
          p.removeEventListener("transitioncancel", gone);
          close.current();
        }
        return;
      }
      set("", true);
    };
    // A touch the browser takes over (a scroll, a system gesture) puts the sheet back; it never closes it.
    const cancel = () => { g = null; if (!closing) set("", true); };
    p.addEventListener("touchstart", start, { passive: true });
    p.addEventListener("touchmove", move, { passive: false });
    p.addEventListener("touchend", end);
    p.addEventListener("touchcancel", cancel);
    return () => {
      p.removeEventListener("touchstart", start);
      p.removeEventListener("touchmove", move);
      p.removeEventListener("touchend", end);
      p.removeEventListener("touchcancel", cancel);
      p.removeEventListener("transitionend", gone);
      p.removeEventListener("transitioncancel", gone);
    };
  }, []);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={root} style={view ? { top: view.top, height: view.height, bottom: "auto" } : undefined} className="fixed inset-0 z-20 flex items-end" role="dialog" aria-modal="true" aria-label={label}>
      {/* The dimmed area closes it by touch; the × below is the Close a screen reader or keyboard finds. */}
      <button type="button" aria-hidden tabIndex={-1} onClick={onClose} className="absolute inset-0 animate-[fade_.2s_ease-out] bg-black/25" />
      {/* Floats a little off the screen edges, with rounded corners all round, like iOS sheets. */}
      <div ref={panel} style={view ? { marginBottom: 8, maxHeight: view.height - 16, ...(tall && { height: view.height - 16 }) } : undefined} className={`relative mx-auto mb-[max(0.5rem,env(safe-area-inset-bottom))] flex max-h-[90dvh] ${tall ? "h-[90dvh] " : ""}w-[calc(100%-1rem)] max-w-md ${wide ? "min-[640px]:max-w-[min(calc(100vw-3rem),72rem)] " : ""}animate-[rise_.35s_cubic-bezier(.2,.9,.25,1)] flex-col overflow-hidden rounded-[2.25rem] border-[0.5px] border-white/40 bg-bg/90 shadow-2xl backdrop-blur-2xl will-change-transform dark:border-white/10`}>
        <div data-handle className="relative flex cursor-grab flex-col items-center gap-2 pb-3 pt-2">
          <span className="h-[5px] w-9 rounded-full bg-muted/40" />
          {/* A close you can see (Nov 9): the strip above a tall sheet is thin, and a pull down isn't obvious. */}
          {!hideClose && (
            <button type="button" aria-label="Close" onClick={onClose} className="glass absolute right-3 top-3 flex size-8 items-center justify-center rounded-full text-muted transition active:scale-90 before:absolute before:-inset-1.5 before:content-['']">
              <Icon name="close" className="size-[18px]" strokeWidth={2} />
            </button>
          )}
          {title && <h2 className="t-headline px-12 text-center text-balance">{title}</h2>}
        </div>
        <div ref={body} data-sheet-body className="overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
        {footer && <div className="border-t border-line/70 px-4 pb-4 pt-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/**
 * ⋯ as a native-style bottom Action Sheet: centered rows, destructive items in red, and Cancel below.
 * `label` names the trigger button for screen readers.
 */
export type MoreOption = { value: string; label: string; off?: boolean; danger?: boolean; checked?: boolean };
export function MoreMenu({ label, title, options, onPick }: {
  label: string; title: string; options: MoreOption[]; onPick: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => setOpen(true)}
        className="relative flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition before:absolute before:-inset-1 before:content-[''] active:scale-90 active:bg-sunk"
      >
        <Icon name="more" className="size-5" strokeWidth={2.6} />
      </button>
      {open && (
        <Sheet label={label} title={title} hideClose onClose={() => setOpen(false)}>
          <div className="space-y-3 pb-1">
            <Group>
              {options.map((o) => {
                const isDanger = o.danger || /^(Remove|Delete|Take off)\b/i.test(o.label);
                return (
                  <button
                    key={o.value}
                    type="button"
                    disabled={o.off}
                    aria-pressed={o.checked}
                    onClick={() => {
                      setOpen(false);
                      onPick(o.value);
                    }}
                    className={`relative flex min-h-[52px] w-full items-center justify-center px-10 py-3 text-center t-body font-medium transition active:bg-sunk disabled:opacity-45 ${
                      isDanger ? "text-alert" : "text-ink"
                    }`}
                  >
                    {o.checked && <Icon name="check" className="absolute left-4 size-5 text-accent" strokeWidth={2.2} />}
                    {o.label}
                  </button>
                );
              })}
            </Group>
            <Button variant="secondary" className="w-full" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}
