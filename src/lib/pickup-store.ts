// The household's pickup store the helper switches Safeway to Pickup at (docs/CHECKOUT.md, "Switches Safeway to
// Pickup"). The store checkout learned (the "Checkout" tab) always wins. Only when checkout hasn't learned one, the
// "Pickup store" tab: one row, written on Dev by the clone of Dec 1 (Matt had to choose Pickup by hand on Dev because no
// store was sent); scripts/copy-prod-to-dev.mjs leaves Checkout and this tab as Dev's own. Used for switching only; checkout's own checks read
// the Checkout tab alone, and placing is never sent a store.
import { loadSettings } from "./checkout";
import { readTab } from "./store";

const TAB = "Pickup store";

/** A store's street as it's kept: spaces squashed, 120 characters at most. */
const clean = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 120) : "");

/** The store to switch Safeway to Pickup at ("" for none: the helper then never switches). */
export async function pickupStore(): Promise<string> {
  const learned = (await loadSettings()).store;
  if (learned) return learned;
  try { return clean((await readTab(TAB))[1]?.[0]); } catch { return ""; }
}
