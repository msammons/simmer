// The Safeway helper's thinking, kept in Simmer so it can change without reinstalling the helper (extension-dev/). The
// helper is only hands: it asks Simmer what to fill (`prepare`), reads Safeway's pages using the page details here
// (`PAGE`), and asks Simmer which product to take (`choose`). Plain JavaScript, shared by Simmer's server, its tests
// and the helper's end-to-end check (scripts/extension-test.mjs).

/**
 * How the helper goes about it. `pause`: between jobs that aren't checkout's, so it moves like a person and Safeway can
 * catch up. `usualClear`/`usualGap`: a usual product is taken without asking only when one result matches it this well,
 * this far ahead of the next. `mostOfOne`: the most of one thing a plain count can ask for. `stepWait`: how long to wait
 * for Safeway after a tap. `resultsTries` × `resultsWait`: how long to watch a page for its products (`cartTries` ×
 * `resultsWait` on the cart page); since 26.11.19 the helper watches the page change rather than looking again and again,
 * and these only set its limit. `noResultsHold`: how long Safeway must keep saying "no results" before a search counts
 * as finding nothing (it says so for a moment while loading).
 */
export const SETTINGS = { pause: 1500, resultsTries: 25, resultsWait: 800, usualClear: 0.8, usualGap: 0.2, mostOfOne: 12, stepWait: 10_000, cartTries: 8, noResultsHold: 4000, signedOutHold: 8000 };

/**
 * Safeway's pages, as data the helper reads them with (patterns are matched without regard to case). Safeway's pages
 * aren't documented and change; when they do, this is what to fix, and the helper picks it up on its next run. As of
 * Oct 2026 (read from Safeway's own page code), each search result is a <product-item-al-v2> tile: its title is
 * [data-qa="prd-itm-pttl"] with id "pg<product number>", there's no link to the product's page, and its quantity
 * control has an "Add <product>" button that turns into "Remove/Decrease Quantity…" and "Increase Quantity…" buttons
 * around a quantity box once it's in the cart. Older pages linked each product to /shop/product-details.<number>.html;
 * that still works as a fallback.
 */
export const PAGE = {
  site: "https://www.safeway.com",
  searchPath: "/shop/search-results.html?q=",
  productPath: "/shop/product-details.{id}.html",
  cartPath: "/erums/cart",
  // The cart page (helper 1.2 on): read with the same details as search results, with these in place where given.
  // Not yet seen on the real site; a `sample` of the cart page would show what to put here.
  // `cartList`: the cart page's own list of what's in the cart ("safeway Cart", saved real page Oct 31), so a product
  // further down the page isn't taken for one in the cart.
  cartItems: { cartList: "[role=region][aria-label$=' cart' i]" },
  // A cart row Safeway can't fill has no Add and no + / −, only words like these (Safeway's page code, Dec 2: "This item
  // is out of stock", "Out of Stock"). Read only inside the cart page's list; the row counts as in the cart, with Safeway's
  // words. A page without that list marks nothing unavailable.
  // Matched against one piece of the row's words, whole.
  unavailable: "(?:this item is )?out of stock|(?:currently )?unavailable|sold out|no longer available",
  // Seen on the real site (Nov 2): "Your shopping cart is empty." in .empty-cart-container.
  emptyCart: "your cart is empty|cart is empty|no items in (your )?cart",
  // Safeway shortens long titles on screen ("Pop-Tarts Toaster Pastries Fro...s 12 Count"); the whole name is then
  // read from the product's buttons ("Add <name>", "Increase Quantity 1 unit of <name>") with this taken off the front.
  fullName: "^(?:add|remove|decrease|increase)(?:\\s+quantity)?(?:\\s+\\d+\\s+units?)?(?:\\s+of)?\\s+",
  tile: "product-item-al-v2, product-item-al-v1",
  title: '[data-qa="prd-itm-pttl"]',
  tileId: { selector: "[id^='pg']", pattern: "^pg(\\d+)" },
  link: { selector: 'a[href*="product-details."]', pattern: "product-details\\.(\\d+)\\.html" },
  price: { selector: '[data-qa="prd-itm-prc"]', pattern: "\\$\\d+(?:\\.\\d{2})?(?:\\s*(?:each|/\\s*lb|/\\s*ea|per lb))?" },
  // The cart page's count is words in a button-like box (".stepper-amount", "3 - click to specify a quantity"), with a
  // hidden copy for small screens (".stepper-qty-round"); read from a capture of the real page, Oct 31.
  // On the search page (a capture of the real page, Oct 31) the count is the middle button of the stepper:
  // `<button data-qa="qty-stppr-qtymsg" aria-label="2 units of <name> in cart. Click to update">2</button>`.
  qtyBox: '[data-qa="qty-stppr-qtymsg"], [data-qa="prd-qty-stppr-qtybox"], input[type="number"], input[aria-label*="quantity" i], input[name*="qty" i], [role="spinbutton"], .stepper-amount, .stepper-qty-round',
  // Pictures: Safeway's search page loads them as they're scrolled to, so a picture further down has only
  // `data-src` ("//images.albertsons-media.com/is/image/ABS/<id>?..."); every product's picture is also at `image`.
  imageAttrs: ["currentSrc", "src", "data-src", "data-srcset", "srcset"],
  image: "https://images.albertsons-media.com/is/image/ABS/{id}?$grid-product-card-desktop$&defaultImage=Not_Available",
  // `not`: Adds that aren't a product's, by their first words ("Add Note <product>" on the cart page): only the start of
  // the label is looked at, so a product whose name says "list", "note" or "clip" still has its Add (Nov 23).
  add: { label: "^add\\b", not: "^add\\s+(?:(?:to|a|my)\\s+)*(?:list|note|coupon|clip)" },
  // Taking the last product out of the cart asks "Empty Safeway cart ... Are you sure?" with "No, don't remove" / "Yes,
  // remove" (seen Oct 31). The helper answers yes only right after its own − at one, which Sam asked for with the trash.
  confirmRemove: "^yes,?\\s+remove$",
  // Safeway's messages that can come up instead of an Add taking (read from the real search page, Nov 23, where they
  // sit hidden): a "Session Expired … Please sign in to continue" box (#sessionTimeoutModal), a "Sorry, we're having
  // issues. We cannot complete your request at this time." box (#errorModal), and a toast (#toastMessage). A box or
  // toast that shows after the Add is reported in Safeway's words (`fine`: words that mean it took, not counted);
  // `signedOut`: words that mean Safeway signed out.
  addProblem: {
    selector: "#sessionTimeoutModal, #errorModal, #toastMessage, [role=dialog], [role=alertdialog], [aria-modal=true]",
    signedOut: "session (is |has )?expired|sign in to continue|please sign in",
    fine: "\\badded\\b|has been updated",
  },
  // + and −, by the first words of the button ("Increase Quantity 1 unit of <product>", "Decrease quantity"), so a
  // product named "… Plus" can't make its Decrease look like + (Nov 23).
  plus: "^(?:increase|increment|add one|add another|plus)\\b|^[+＋]$",
  minus: "^(?:decrease|decrement|remove one|remove quantity|minus)\\b|^[-−–]$",
  inCartText: "(\\d+)\\s+in\\s+cart",
  cart: { selector: "header a, header button, [aria-label*='cart' i], [data-qa*='cart' i]", label: "cart", links: "[aria-label*='cart' i], [data-qa*='cart' i], a[href*='cart']" },
  signIn: "^sign in$",
  noResults: "no (search )?results for",
  productLinks: "a[href*='product']",
  // Safeway's own session note (Nov 23, read on the real site after signing in and choosing Pickup): a cookie the page
  // can read, JSON written as an address part, whose COMMON.userType was "C" (a signed-in customer; a guest is likely
  // "G", not seen) and COMMON.preference "Dug" (pickup; what it holds with nothing chosen, or for delivery, isn't seen).
  // Signed in with Pickup not chosen, Safeway sends every page to its home page, the cart too (Nov 23). Missing or
  // unreadable, or any other user, the helper judges as it did before.
  session: { cookie: "SWY_SHARED_SESSION_INFO", customer: "C", pickup: "Dug" },
  // Safeway's Delivery-or-Pickup box (seen on the real site Nov 23, saved as safeway/pickup box.html): the header's
  // "Pickup at … / Delivery to …" button opens it; its Pickup tab shows store cards, each with its street on the first
  // line and one button, "Select" or "Selected". The helper switches Safeway to Pickup at the household's store with these
  // (Sam, Nov 23: "i want this process to be automated. ideally i never touch safeway"; docs/CHECKOUT.md).
  // Set to In Store (live, Nov 25, Robin's account): the same button, showing the store ("Instore at <street>"), one copy
  // per screen size with one showing; the box opens on its In Store tab, whose cards say "Selected" for the store, while
  // the Pickup tab's cards for it say "Select" (Sam, Nov 25: In Store is switched too). Safeway builds the header a moment
  // after its home page loads: `wait` is how long each part is watched for.
  pickupBox: { open: "#openFulfillmentModalButton", box: "#storeFulfillmentModal", tab: "#modal-tab-pickup-btn", pane: "#fulfilmentPickup", card: ".card-store", close: "#closeFulfillmentModalButton", wait: 8000 },
  // Signing Sam in through Google (Sam, Nov 24: "Yes build it"; docs/CHECKOUT.md). Safeway's sign-in page (saved real
  // pages, Nov 24) holds a box with one "Sign in with Google" button (its aria-label and its words both say so); its
  // script sets the tab's address to Safeway's sign-in service, which goes on to Google in the same tab. Google's "Choose
  // an account" list (saved Nov 24, safeway/google chooser.html) has one link per account, its address in
  // `data-identifier`. Anything else Google shows (a password, a code, a check that it's a person, a consent screen) is
  // a stop. `returnPath`: where the sign-in service sends the tab back to Safeway before Safeway's own page.
  // `service`: Safeway's sign-in service, the hop before and after Google (Safeway's own page code names it as its sign-in
  // issuer; its page's title says "Albertsons B2C IDP - Sign In"). The helper may read it (extension-src/manifest.json),
  // never press on it. Dec 2, Matt's cold starts on Dev: after Sam's account was pressed, the tab sat on it, in the
  // background, past the 30 s wait, and the record said "Google asked for more". Now the tab landing there is waited on
  // `serviceWait` more, and still there, what it shows is kept in the job's record (`service`).
  // Its hosts, either: Safeway's live page settings (`initOktaConfig`, saved Search Results page) send sign-in to
  // `ciam.albertsons.com` (the same service under Albertsons' own name, `issuerSingleDomain`); its code also names
  // `albertsons.okta.com`. Dec 3, Matt's cold start on 26.12.2.2: no "service" step and still "Google asked for more", so
  // the tab was on the first, which the helper couldn't read or tell apart.
  // `forward` (Dec 3, Matt: "foreground the tab"): once on Google, the Safeway tab is brought to the front of its window
  // for the account press and the hop back to Safeway, then the tab that was in front is put back. Never otherwise.
  google: {
    signInPath: "/account/sign-in.html",
    returnPath: "/bin/",
    service: ["ciam.albertsons.com", "albertsons.okta.com"],
    forward: true,
    serviceWait: 30000,
    button: "^(?:(?:sign in|continue) with google\\s*)+$",
    openAfter: 3000,
    host: "accounts.google.com",
    account: "[data-identifier]",
    password: "input[type=password]",
    captcha: "iframe[src*='recaptcha'], iframe[title*='recaptcha' i], #captchaimg, img[src*='Captcha']",
    captchaWords: "captcha|unusual traffic|not a robot",
    fields: "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button])",
  },
  // Safeway's Purchases page, read after the cart page says it's empty (helper 1.3 on), to tell an order that went
  // through from a cart that only emptied (Nov 3). Its "Online" tab says exactly `none` when there are no orders. A
  // listed order has never been seen, so `entry` is a guess at what holds one, and an entry only counts when it has a
  // date (`date`); the page's words are kept in the job's result so a real order can show what to put here.
  orders: {
    path: "/order-account/orders",
    tab: "^online$",
    none: "you have no orders placed within the last 90 days",
    entry: "[data-qa*='order' i]:not(button):not(a), [class*='order-card' i], [class*='ordercard' i], [class*='order-item' i], [class*='orderitem' i], [class*='order-tile' i], li[class*='order' i], article",
    date: String.raw`\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b`,
  },
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * The calendar dates written in a piece of Safeway's page ("Placed Nov 3, 2026", "Tue, Nov 4", "11/03/26"), as
 * "YYYY-MM-DD". A date without a year is this year's, unless that's more than two months ahead (then last year's).
 * @param {string} text @param {string} today "YYYY-MM-DD"
 */
export function datesIn(text, today) {
  const year = Number(today.slice(0, 4));
  const out = [];
  const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);
  const guess = (m, d) => {
    const s = iso(year, m, d);
    if (!s) return null;
    if (s > addMonths(today, 2)) return iso(year - 1, m, d);
    if (s < addMonths(today, -9)) return iso(year + 1, m, d);
    return s;
  };
  for (const found of String(text ?? "").matchAll(new RegExp(PAGE.orders.date, "gi"))) {
    const s = found[0].toLowerCase();
    const num = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (num) { const y = Number(num[3]); const d = iso(y < 100 ? 2000 + y : y, Number(num[1]), Number(num[2])); if (d) out.push(d); continue; }
    const m = MONTHS.indexOf(s.slice(0, 3)) + 1, day = Number(s.match(/\s(\d{1,2})/)?.[1]), y = s.match(/(\d{4})$/)?.[1];
    const d = y ? iso(Number(y), m, day) : guess(m, day);
    if (m && d) out.push(d);
  }
  return out;
}
const addMonths = (date, n) => { const [y, m, d] = date.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, d)); return t.toISOString().slice(0, 10); };

/**
 * Whether Safeway's Purchases page shows an online order placed since the cart was filled: the Online tab was found
 * and showing (so in-store purchases can't count), its "no orders" words aren't there, and some order entry has a date on or after the day the cart was last filled. An entry's earliest
 * date is taken as when it was placed (a delivery date comes after it), so an older order still on its way doesn't
 * count. Nothing read, or a cart with nothing in it, is never an order.
 * @param {{ online?: boolean, none?: boolean, entries?: string[] } | null | undefined} orders what the helper read
 * @param {string} filled the day the cart was last filled, "YYYY-MM-DD" ("" when the cart is empty)
 * @param {string} today "YYYY-MM-DD"
 */
export function orderSince(orders, filled, today) {
  if (!orders || orders.online !== true || orders.none === true || !filled) return false;
  return (orders.entries ?? []).some((e) => {
    const dates = datesIn(e, today).sort();
    return dates.length > 0 && dates[0] >= filled;
  });
}

/**
 * A product's picture address: the one read from the page when it's a real one (made https), else Safeway's picture
 * for that product number (`PAGE.image`), so a picture Safeway hadn't loaded yet still shows.
 * @param {string} id @param {string} [read]
 */
export function imageFor(id, read = "") {
  const s = String(read ?? "").trim().split(/[\s,]/)[0] ?? "";
  const url = s.startsWith("//") ? `https:${s}` : s;
  if (/^https:\/\/[^\s"'<>]+$/.test(url) && !/^data:|placeholder|blank\.gif|spacer/i.test(url)) return url.slice(0, 500);
  return /^\d+$/.test(String(id ?? "")) ? PAGE.image.replace("{id}", String(id)) : "";
}

/** Everything the helper needs from Simmer to start: how to read Safeway, how to go about it, and what to fill. */
/** @type {(list: Parameters<typeof prepare>[0], picks: Parameters<typeof prepare>[1]) => object} */
export const helperStart = (list, picks) => ({ page: PAGE, settings: SETTINGS, items: prepare(list, picks) });

/**
 * The list's Safeway items, ready to fill: what to search for first (the remembered product, else the usual one, else
 * the item), how many, and the remembered pick. `picks`: { item, id, name }[] as kept in Simmer.
 */
/**
 * @param {{ items?: ListItem[], staples?: Staple[] } | null | undefined} list
 * @param {{ item: string, id: string, name: string, image?: string }[]} [picks]
 */
export function prepare(list, picks = []) {
  const byKey = new Map(picks.map((p) => [keyOf(p.item), { id: p.id, name: p.name, ...(p.image && { image: p.image }) }]));
  return safewayItems(list).map((it) => {
    const usual = usualFor(it, list?.staples), picked = byKey.get(keyOf(it.item)) ?? null;
    return { id: it.id, item: it.item, quantity: it.quantity ?? "", usual, picked, query: searchFor(it, usual, picked), want: howMany(it.quantity, picked?.name || usual) };
  });
}

const STOP = new Set(["a", "an", "the", "of", "and", "or", "with", "for", "fresh", "each", "oz", "fl", "lb", "ct", "pack", "pk", "count"]);

/** "Lucerne 2% Reduced Fat Milk - 1/2 Gallon" → ["lucerne", "2%", "reduced", "fat", "milk", "1/2", "gallon"]. */
export function words(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9%/.]+/g, " ").split(" ").map((w) => w.replace(/^\.+|\.+$/g, "")).filter((w) => w && !STOP.has(w));
}

/** The words a product name shares with what we're after, as a share of what we're after: 0 to 1. Plurals count. */
export function score(name, target) {
  const want = words(target);
  if (!want.length) return 0;
  const have = new Set(words(name).flatMap((w) => [w, w.replace(/e?s$/, "")]));
  return want.filter((w) => have.has(w) || have.has(w.replace(/e?s$/, ""))).length / want.length;
}

/** The key a pick is remembered under: the item as written on the list, tidied. */
export const keyOf = (item) => words(item).join(" ");

/** What Simmer's list sends to Safeway: unchecked Safeway items, leaving out the "check you have these" ones. */
/** @typedef {{ id: string, item: string, quantity?: string, store: string, checked?: boolean, check?: boolean }} ListItem */
/** @typedef {{ item: string, product?: string }} Staple */
/** @type {(list: { items?: ListItem[] } | null | undefined) => ListItem[]} */
export const safewayItems = (list) => (list?.items ?? []).filter((i) => i.store === "safeway" && !i.checked && !i.check);

/** The usual product for an item, from the house's staples. */
/** @param {{ item: string }} item @param {Staple[] | undefined} staples */
export function usualFor(item, staples) {
  const k = keyOf(item.item);
  return (staples ?? []).find((s) => s.product && keyOf(s.item) === k)?.product ?? "";
}

/**
 * What to type in Safeway's search: the item's own name, without its amount, size or container ("2 lb ground beef" →
 * "ground beef", "can canned pumpkin" → "canned pumpkin", "9-inch homemade pie crust" → "pie crust"). The remembered and
 * usual products aren't searched by their full names (those carry sizes, and Safeway shortens long ones); they're
 * shown first when the search finds them.
 * @type {(item: { item: string }, usual?: string, picked?: { id?: string, name?: string } | null) => string}
 */
export const searchFor = (item) => searchWords(item.item);

const AMOUNT = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|[½¼¾⅓⅔⅛])(?:\s*(?:-|to)\s*(?:\d+\/\d+|\d+(?:\.\d+)?))?`;
const UNIT = "cups?|c|tablespoons?|tbsps?|tbsp|teaspoons?|tsps?|tsp|pounds?|lbs?|ounces?|oz|fl\\.? oz|grams?|g|kilograms?|kg|ml|liters?|litres?|l|quarts?|qt|pints?|pt|gallons?|gal|dozen|count|ct|packs?|pk|inch(?:es)?|in|cm";
const CONTAINER = "cans?|jars?|packages?|pkgs?|bags?|boxes|box|bottles?|cartons?|containers?|tubs?|bunch(?:es)?|heads?|sticks?|packets?|envelopes?|pouch(?:es)?|loaf|loaves|bunches";
const NOT_BOUGHT = /\b(?:homemade|home-made|store[- ]bought|prepared|to taste|as needed|optional|for serving|divided|plus more)\b/gi;

/** An item as Safeway should be searched for it: its name, without amounts, sizes, containers or how it's prepared. */
export function searchWords(item) {
  const raw = String(item ?? "").replace(/\s+/g, " ").trim();
  let s = raw.replace(/\([^)]*\)/g, " ").split(/,| - | – /)[0];
  // Sizes anywhere: "9-inch", "15 oz", "1/2 gallon", "18 count".
  s = s.replace(new RegExp(String.raw`(?:^|\s)${AMOUNT}\s*-?\s*(?:${UNIT})\.?(?=\s|$)`, "gi"), " ");
  // A leading amount and container: "2 cans black beans", "a bag of spinach", "can canned pumpkin".
  s = s.trim().replace(new RegExp(String.raw`^(?:(?:${AMOUNT}|an?|one|two|three|four|a few|a couple(?: of)?)\s+)?(?:(?:${UNIT}|${CONTAINER})\.?\s+)?(?:of\s+)?`, "i"), "");
  // A trailing amount: "lemons x3", "eggs 1 dozen", "milk 2".
  s = s.replace(new RegExp(String.raw`\s+(?:x\s*)?${AMOUNT}(?:\s*(?:${UNIT}|${CONTAINER}))?\s*$`, "i"), "");
  s = s.replace(NOT_BOUGHT, " ").replace(/\s+/g, " ").trim();
  return s || raw;
}

/**
 * A product's name as Safeway search words: up to where Safeway shortened it ("…"), without the size after " - ".
 * "Pop-Tarts Toaster Pastries Fro...s 12 Count - 20.3 Oz" → "Pop-Tarts Toaster Pastries".
 */
export function nameWords(name) {
  const s = String(name ?? "").replace(/\s+/g, " ").trim();
  const cut = s.search(/\.{3}|…/);
  const before = cut >= 0 ? s.slice(0, cut).replace(/\s*\S*$/, "") : s.split(/ - | – /)[0];
  return before.trim() || s;
}

/**
 * How many to add. Only plain counts mean more than one; "2 lb" or "a dozen" is one of whatever Safeway sells. A count
 * that one package holds is one package: 2 eggs is one "18 Count" carton, not two (Nov 3).
 * @param {string} [product] the product's name, when known
 */
export function howMany(quantity, product) {
  const q = String(quantity ?? "").trim().toLowerCase();
  const holds = /\bdozen\b/i.test(product ?? "") ? 12 : Number(String(product ?? "").match(/\b(\d+)\s*-?\s*(?:count|ct|pack|pk|pc|pieces?)\b/i)?.[1] ?? 0);
  if (/^\d+$/.test(q) && holds > 1) return Math.max(1, Math.min(Math.ceil(Number(q) / holds), SETTINGS.mostOfOne));
  if (/^\d+$/.test(q)) return Math.min(Math.max(Number(q), 1), SETTINGS.mostOfOne);
  if (q === "couple") return 2;
  return 1;
}

/**
 * Which product to add, or which to ask about. A remembered pick wins when it's there. A usual product is taken
 * without asking only when one result matches it clearly. Everything else is asked, with every product found, the
 * likeliest first.
 */
/**
 * @param {{ id: string, name: string }[]} products
 * @param {{ picked?: { id: string, name?: string } | null, usual?: string, item?: string }} wanted
 */
export function choose(products, { picked, usual, item }) {
  const all = (products ?? []).filter((p) => p && p.id && p.name);
  if (!all.length) return { none: true };
  const mine = picked && all.find((p) => p.id === picked.id);
  if (mine) return { pick: mine, why: "remembered" };
  if (usual) {
    const ranked = all.map((p) => ({ p, s: score(p.name, usual) })).sort((a, b) => b.s - a.s);
    if (ranked[0].s >= SETTINGS.usualClear && (ranked.length === 1 || ranked[0].s - ranked[1].s >= SETTINGS.usualGap)) return { pick: ranked[0].p, why: "usual" };
  }
  const target = usual || item;
  // Safeway's own order breaks ties, so a sponsored result that matches no better than the rest doesn't jump ahead.
  const ranked = all.map((p, i) => ({ p, i, s: score(p.name, target) })).sort((a, b) => b.s - a.s || a.i - b.i);
  return { ask: ranked.map((r) => r.p) };
}
