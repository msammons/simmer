# Simmer: how it's built

Simmer started from the foundation of **Head Out** (a sibling app), the family's day-out planner. This page is the
shape of the app and the lessons that came from building Head Out, so they don't have to be learned twice.

## The shape

- **A home-screen web app for iPhone.** Next.js 16 (App Router, React 19, TypeScript, Tailwind v4) on Vercel. One page
  (`src/app/page.tsx` → `components/App.tsx`); screens are views inside it, not routes. It installs to the home screen
  (`app/manifest.ts`, `public/icon*.png`) and works offline (`public/sw.js`).
- **No accounts.** One household passcode, typed once per phone and sent as the `x-passcode` header. Every API route
  checks it (`lib/auth.ts`, fails closed). `/api/version` is the exception: it's only a build id.
- **The data lives in Upstash Redis** (since Nov 11, Sam; the Google Sheet's limit of about 60 reads and writes a minute
  ran out in a busy minute). Everything is in `lib/store/` (Nov 19: one storage path). Each "tab" is kept as its rows
  exactly as the Sheet had them, under `simmer:tab:<name>` (`tabs.ts`); every change is a transaction that runs again
  from fresh rows if someone else wrote meanwhile. Domain code never handles rows: each tab is a table of typed records
  (`table.ts`), read by header name in any column order and capitalization (a row that doesn't read is skipped, never
  fatal, and kept as it is), and written back with the tab's own headers, unchanged rows exactly as they were. Without
  Redis keys (local dev, tests, the smoke and helper checks) the same code runs against an in-memory store, each tab
  starting as its sample in `data/` (`memory.ts`); nothing else asks which store it has. The server keeps the last good
  copy of the Profile for 60 s (`lib/data.ts`). The Sheet is only an export (`lib/export/sheet.ts`, `/api/export`, no
  longer in Settings); nothing reads it, so it isn't edited by hand. The five Morales apps share the one free Redis
  database, each under its own key prefix.
- **Code owns facts; the model reads and files.** Anything checkable (dates, times, quantities, what's on the list, every
  amount and name on it) comes from code (`lib/words.ts`, `lib/groceries.ts`). Gemini (`lib/gemini.ts`, structured
  JSON output, retries, a lighter fallback model) only reads a recipe from a page, photo or file (`lib/recipes.ts`) and
  guesses where a new item is bought and filed (`lib/groceries.ts`); code checks what it returns. In Head Out, people's names were swapped for roles ("Adult A", "Child, 10") before anything was sent to the
  model and swapped back after; keep doing that.
- **Errors in plain words.** Server failures become "That didn't load. Try again in a minute." (`lib/friendly.ts`);
  problems written for people are thrown as `AppError` and shown as is. A dropped connection reads "No connection…".

## The interface

Everything comes from `components/ui.tsx`, so every screen looks and behaves the same:

- `BrandBar` on every screen: the Simmer lockup top left (it never moves), at most one action then the same Settings
  button top right (`OpenSettings`, set once in `App.tsx`, so screens don't pass it), pinned and blurred over the page.
  A tab has no visible title (its name is for screen readers). `TopBar` is the bar plus a large title for a screen you
  drill into (a recipe), with a round back chevron before the title, named for the screen below; swiping right also goes
  back (`useSwipe`). Settings holds a line on sending feedback, Ordering (Face ID, limit per order, pickup store, card, on/off), Safeway's sign-in, the look and the release.
- Navigation is one back stack in `App.tsx`: a tab (Recipes, Meals, List or Shop; the List's code is `Stock.tsx`) with
  screens pushed on it (a recipe). Back pops; a tab tap starts that tab fresh. The tab bar shows on every screen, the stack's tab lit. Sheets
  name what they show (a week, a night, an item) rather than holding a copy, so a refresh shows in them. A passcode
  turned down by any request (the client sends `SIGNED_OUT`) closes everything and asks for it again.
- `BrandBar` stays uniform and slim on every tab (the Simmer lockup top left, `New plan` and `Settings` top right, with Feedback long-press). Primary add and cart actions live in `FloatingBar` anchored directly above `TabBar` (nested 4 px inside `TabBar`'s capsule): matching `44 px`-tall tab-column-width (`FLOATING_PILL_W`) transparent floating glass icon-only pills `FloatingAdd` (centered `+` bottom-right over the last tab on Recipes, List, and Shop) and Shop's `Check out` pill (centered cart icon bottom-left over the first tab, colored accent orange when ready) with subtle borderless status text beside it when active. List's `⋯` (`Show all groups`) and Shop's flush `All stores ⌄` store/view filter pill sit unpinned in the upper-right of the list. `Group`/`Row` (inset grouped lists), `Button` (primary is tinted glass; no gradients on anything you tap), `Sheet` (one grabber, pull down to close, rides above the keyboard), `MoreMenu`, `Segmented`, `EmptyState`, `IconBadge`.
- Problems are one `Alert` over the page (a short headline, the reason, OK), never a bar that pushes the page; risky
  actions ask first with one `ConfirmSheet` (headline, one muted line, the action, Cancel). No Undo, no toasts, no
  "Saving…": a change shows at once (every tap, within about 150 ms) and saves behind it; one that fails is put back and
  the alert says why. A first load with nothing saved here shows `Held`, grey rows with Head Out's `.shimmer`; no spinners,
  and no loading words except the helper's steps and each wait's own plain words while a Safeway job or checkout runs
  (Nov 23, Nov 24). No sentence on screen speaks of the app in the third person.
- Settings ends with the release as YY.M.D (`NEXT_PUBLIC_VERSION`, worked out in `next.config.ts`).
- Type scale `t-*` utilities and colors as CSS variables in `app/globals.css`. Themes set `--accent` and a brand gradient
  (`--g1..g3`) used only on non-interactive brand surfaces. Simmer (tomato, matching the icon; the default), Apricot (the original warm orange), then plain iOS colors.
  The accent is for things you tap; a dinner's things on the List also have their names in it.
- One line-icon set (`components/icons.tsx`). No emoji anywhere.

## The screens

- **Meals** (`Week.tsx`): opens on today; days from today (7, or 14 with Show more days), each with its meals and, last,
  one Add meal row; every past day with a meal sits above, kept for good (Nov 24). Add meal opens a sheet of her recipes
  (search, a pill for each kind with All first, every kind under its heading); typed words that aren't one of her recipes' names are offered first as Add “Pizza out”, a write-in meal (Robin, Dec 3): her words as the meal, under the pill's kind, with no ingredients, nothing for the List or Shop, and not saved to Recipes (`writeIn`); a meal's ⋯ moves it to another day or
  takes it off (asking first). A meal shopped for, or whose day has passed, is dimmed (`isOld` in `lib/week.ts`); its ⋯
  switches it back on (on today, if its day has passed), putting its things on the list again. Any new meal's things go on
  the list whatever its day (`onTheList`). New plan is also offered on Check out's "Ordered" result.
  New plan, in the top bar, asks first: every dinner stays, dimmed, and is logged as made; ticked things and Stock's
  answers come off; the Safeway cart stays; what wasn't bought is named, Keep them or Clear them. Simmer never picks
  meals. Rules in `lib/week.ts`, `lib/plan.ts`.
- **List** (`Stock.tsx`, `lib/stock-rows.ts`): what the house keeps, by section (Fresh, Pantry, Freezer, Household), A to Z.
  Every row is answered Have (✓) or Need (a cart): Need puts it on its store's list, Have checks it, the lit side tapped
  again clears it. Common things always show; specialty things only while they're on the list or answered. What the
  planned dinners need shows in its own section with its name in the accent colour and the amount all of them need
  underneath, and waits there until she says Need. Anything else on the list (added on Shop, say) has a plain row in its
  section, so everything on Shop's lists shows here and can be answered (Sam, Nov 24: sugar was on Shop but not here,
  its kept thing removed while it was Need); Remove from the list takes the thing's rows not bought off the list with
  it, except that a row a dinner also needs keeps the dinner's part (waiting on Have or Need again) and a dinner's own row
  stays (`removalOf`, the same on the phone and the server, Nov 24). When a thing leaves the shopping list by her own
  hand (Need cleared, Have on a Need, Remove from the list), its Safeway cart line comes out too, with no question (Sam,
  Nov 24 night: "isn't removing from list enough signal?"): the List takes it to 0 the way Shop's − does (`leavingBy`,
  `cartLinesOf`), shown at once, with Shop's "Changing the cart…" and, if it doesn't go through, the same alert; a row a
  dinner keeps keeps its line; a + still on its way counts (`linesNow`). A cart line is for the row it was put in for while
  that row is on the list; otherwise for the row of the same name, else the row whose chosen product it is (`tiesOf`, Sam,
  Nov 24 night: Dave's Killer Bread showed twice, its new row and the old line whose row had gone), so a thing never
  shows twice on Shop; a new row made for a thing still in the cart takes the line in the same change (`retieCart`), and
  orders, Mark bought and New plan count it (`heldIds`). Bought rows, New plan, Done shopping and Mark bought keep their own cart rules.
  Put in a group, a thing moves to the part of the list the group is in (`putInGroup`). Things in a group sit together: the header row is tinted and the group
  has a faint outline; tapping its name switches between all its items and only the ones in the cart or needed by a dinner
  (the arrow shows which); a group whose things all show anyway starts open and closes to its name alone. A group's ⋯ has
  Rename group and Remove group only; the list's unpinned upper-right `⋯` keeps **Show all groups**. A group is kept in its own place (the Groups tab, a section and a name; rules in `lib/groups.ts`, with tests) until Remove group, so one with no things left stays (Sam, Nov 24): **Show all groups** shows every group, an empty one as its header alone, and Add's and Put in a group's pickers list every group. Removing, ungrouping or regrouping its last thing keeps it; moving all its things to another section takes it with them. Groups on things before the tab existed read as kept, and the next change to the kept things writes them down (nothing to run by hand). A row's ⋯ moves it, groups it, makes it common or specialty, or removes it. The floating `+` opens an **Add to list** sheet (with hidden-item matches, `Specialty`/`Common`, and a scrollable `Group` chip strip) that marks an item `Need` and closes at once on submit.
- **List items are what's bought** (`parseIngredient`, `bothOf`, `listName` in `lib/words.ts`): no sizes or cuts, "or"
  picks one, "X and Y" splits into two when both are known things, and names that mean the same are one line (spices
  without "ground", kosher salt and salt).
- **Recipes** (`Recipes.tsx`): floating `+` opens Add recipe (from a link, photo, file or typed), then the collection. A typed name alone is saved with a guessed effort and no ingredients (Robin, Dec 3: "Don't want ai recipes!!"), and an ingredient whose words aren't in what was read is dropped (`checkAgainst`). A recipe's page has Add to the plan (which asks for a day), its ingredients, steps and notes.
- **Settings** (`Settings.tsx`, `Ordering.tsx`): first a muted line, "Hold the Settings button on any screen to send
  feedback."; then Ordering and Safeway's sign-in; then the look, one Theme row showing the theme's name that opens the
  phone's own list (a hidden select, as ⋯ menus are; the themes in the same order; a pick shows at once and is kept here;
  light or dark follows the phone); last the release (Sam, Nov 24).
- **Feedback** (`Feedback.tsx`, `lib/feedback.ts`; Sam, Nov 24): holding Settings opens Feedback, the app's own pop-up
  (title, a muted line saying how it opened, "You held the Settings button, which opens this on any screen.", one
  box, Cancel and Send side by side), over everything, sheets and pop-ups included. It appears while the
  finger is still down, once the hold reaches half a second (one timeout started on the press, cleared on release, a move
  of 10 px or a cancel). The hold is watched on the whole page by where the Settings button is, so it works through a
  sheet's or pop-up's dimmed area. On the release the box takes the focus (iPhone raises the keyboard only from a
  touch's own handler) and the tap that would follow is swallowed, so whatever was open stays as it was; a short press is
  a tap as before. Nothing behind it fades, so what's open stays in view (Sam, Nov 24); a hairline (`--line`) and the
  pop-up's shadow set it apart, and an invisible layer keeps taps off the page: a tap outside does nothing, only Cancel
  and Send close it. Holding Settings again while it's open does nothing, so what's typed is never lost. With the keyboard up the pop-up is centred in the part of the screen left above it (`Dialog`'s
  `useTypingView`, as sheets do). What was on screen goes with the words: each tab, screen (`useNote`), sheet (every
  `Sheet` notes its label and title, or its `note`) and pop-up notes itself while it shows, Shop and Safeway add a line
  of state, and the last five alerts are kept. A new sheet needs nothing, or one `note`.

## Shop and Safeway

The Shop tab (`components/Shop.tsx`, with Find and the cart's workings in `Safeway.tsx`, logic in `lib/shop.ts` with tests) is one page, grouped by store: Safeway, then Trader Joe's, then Costco (a store with nothing doesn't show). Store headings sit flush with the left card edge and the **View / Store** filter pill (`All stores ⌄`, plain ink text with no dot or accent tint, opening a sheet with store counts and **Show checked**) sits unpinned flush with the right card edge on the first store heading row (alongside **Add favorites** when Safeway has >1 unadded favorite), while `FloatingBar` above `TabBar` (nested 4 px inside `TabBar`'s capsule) holds the `44 px`-tall tab-column-aligned transparent glass **Check out** pill (centered cart icon over the first tab, colored accent orange when ready) bottom-left with subtle borderless status text beside it and the matching **Add item** pill (centered `+` over the last tab, opening **Add to shop**) bottom-right. Within each store, rows sit under that store's areas (Robin, Dec 3, like AnyList; `lib/areas.ts`, with tests): Safeway Produce, Bakery, Deli, Meat & seafood, Dairy & eggs, Pantry, Snacks & drinks, Frozen, Household, Other; Trader Joe's Produce, Bread, Dairy & cheese, Meat, Pantry, Snacks, Frozen, Other; Costco Produce, Meat, Bakery, Dairy, Pantry, Frozen, Household, Other; empty areas hidden. Areas are Shop's only: the List's four sections stay as they are. A thing's area in each store is remembered by its name in the Ingredients tab (one column per store), guessed with its store and section in the same filing question; things on the list without them are guessed once as the list is read, and the list's answer waits for that one question (up to 20 names, at most 8 s; Sam, Dec 3: guessed after the answer, they showed under Other until the next open), so a read or a change (an add too) comes back with its areas; past that, Pantry, Freezer and Household things show in that area and the rest in Other until the next read. A row's ⋯ has Change area, a short sheet of its store's areas in order with the one it's in checked (Sam, Dec 3: one choice per area made the ⋯ far too long); a pick moves it at once, remembered by name. The check and the picture (or its empty space) sit on the row's middle. Rows follow layout E (Sam, Dec 3): a tick (got it, in the store or delivered), on Safeway rows a small product picture (its space kept empty for a thing still to Find, so names line up; none at the other stores), then the name across the row on up to two lines, and under it the small line with the row's control and ⋯ at its right. A Safeway thing with a chosen product shows Safeway's product name, its size taken off the end and put on the small line ("16 oz · $4.49 · Need 2"); otherwise the household's name and the amount. While Safeway can be reached, a Safeway row also has + (its favorite into the cart), Find (Safeway's choices with pictures, in a sheet, one item at a time) or − n + once it's in the cart; **Add favorites** (no count, styled like a glass pill; Sam, Nov 24) sits inline on the `Safeway` heading row when more than one favorite product is not in the cart yet, on All or Safeway; things put in the cart on Safeway's own site end the Safeway group, followed by a quiet **Mark the Safeway cart bought** button when the cart has items. There's no price beside Check out (Sam, Nov 24: "We can drop the dollar amount by cart"; the total is on the Check out sheet). A product's details (Robin, Nov 29:
the whole name, the picture big enough to read, what flavor it is) open from a Safeway row's name or its ⋯ (Product details;
only the check ticks a row, Sam, Dec 1: "only tapping the check mark should check it"; a row with no Safeway product
has nothing to open; a row's picture opens them too) and from a product's picture or name in Find (`Product.tsx`):
the whole name as the title, the price, and the picture under it (1200 wide from Safeway's picture server, zooming in place by a tap
or two fingers, the page never zooming), then a More details button (Sam, Dec 1: "let's not open full details until the user taps a button"), which shows Safeway's other pictures of it, size, price by the unit,
shoppers' stars, aisle, flavor or type, description, ingredients, directions, warnings and nutrition, all in the app (Sam,
Dec 1: no link out to Safeway, no zoom hint, no maker's address: "too much disclaimer text"). Safeway's bot check turns Simmer's server away (Dec 1: Vercel got "Request unsuccessful"), so More details asks
the server for kept details (`/api/safeway/product`) and, with none, queues a `product` job: the helper fetches the
product's page from inside the Safeway tab, without moving it, and sends back only the page's product data and summary,
which the server reads (`lib/product.ts`), keeps (`lib/product-load.ts`) two weeks under `${NS}:product2:<id>` (a
page that didn't come back, an hour), and the app keeps them while it's open. Check out's state shows by colour only; what's going on is said in subtle borderless status text immediately right of it, idle-hidden
("Changing the cart…" while changes are on their way to Safeway, Nov 24, with an empty cart too: the first thing going
in and the last going out). The View filter sheet holds **Show checked** (on unless turned off here: ticked rows stay
struck through; off, they're hidden) and store filter rows; **Mark the Safeway cart bought** sits quietly at the bottom
of the Safeway section (for when Simmer can't tell the order went through). A new plan empties the lists and writes what was got down as bought.
Opening the app, bringing it back to the front (on any tab, Nov 23) and opening Shop read Safeway's own cart (at most once
a minute unless signed out or not connected), so Simmer's copy matches it and Shop already knows when it opens. A change to something already in the cart (a −, a +
or taking it out) is made on Safeway's cart page first, where the product is listed, from Shop's rows and from Find alike;
only adding something new goes through a search. Taking a thing off the list on the List takes its cart line out too (see List), so
Shop is never left with a loose line for it. Find searches when an item comes up and on Search, never on each letter
typed, ranks results by her own words, and starts each item at the top of its sheet. Find's Back (‹), where it is
("3 of 8") and Skip, Next: <item> or Got it float at the bottom of the sheet (Sam, Nov 24: "It needs to float somehow"):
a bar on the top bar's blurred backing, pinned to the bottom of the results while they scroll and in its own place after
the last product at the end, so it never covers one; the sheet rides above the keyboard, so the bar does too. Old
`?open=lists` addresses land on Shop, as the helper panel's `?open=shop` does. Check out and ordering are in
docs/CHECKOUT.md: Face ID, a limit, test runs, and a checkout fingerprint of the helper (`scripts/checkout-print.mjs`,
`src/lib/checkout-print.json`) that decides when a new test run is needed (a search or cart fix to the helper needs
none). The sheet offers Test run only while one is needed (and not while the helper is out of date, when it wouldn't count),
and after one passes reads Safeway again with the same time and bags and lands on Place order (Sam, Nov 24); Place
order isn't offered while another order is on its way. Whatever stops a reading, a test run or placing shows the
controls its words name: Pick another time (the times read afresh) and, unless the time itself has gone, Try again (the
same time and bags); "not sure the order went through" offers neither. What it offers is plain code in
`lib/checkout-sheet.ts`, with tests.

Safeway can't be reached from Simmer's server, so searches and cart changes are **jobs** done by the Safeway helper in
Chrome on a computer (`extension-src/`): Simmer queues a job (`/api/safeway/jobs`, `lib/jobs.ts`, the "Safeway jobs" rows,
pruned as it goes), the helper takes it, does it on safeway.com and reports back (the app follows it with one request at a
time that the server answers once the job's finished, its step changes, or after about 20 s: `waitForJob`, no timer in the app); a quantity set on Safeway goes into
Simmer's cart ("Safeway cart" rows, `lib/safeway.ts`, with a `cart` column so more carts can be kept later) and a
product added for an item becomes that item's pick (the Safeway rows, now with the product's picture address; pictures
are shown from Safeway, never stored). The helper's last check-in (each time it asks for jobs or reports one) is kept
too. A job is judged by what happened, not how long it's been (Nov 23, Sam): while the helper works on a job, every job
behind it waits and the app keeps following; a job is "not answering" only when nothing has come from the helper since it
was queued and it's working on nothing (the 20 s pickup window is how long that silence is waited for); a job taken and
never reported is given up after a five-minute backstop, unless the same helper asks for work again without it and
without a report kept for it (Chrome stopped it mid-job): then it's "lost" at once and never done again (not checkout's
jobs, which keep their own rules). Signed in on the computer with Pickup not chosen on Safeway (Nov 23: Safeway then sends every page home) is kept apart
from signed out (`noPickup`, from Safeway's own session note): Shop's status line says "Choose Pickup on Safeway" and the
cart is hidden as when signed out. Signed out, Choose Pickup or Not connected, Shop's greyed Check out looks again when
pressed, the status line reading "Looking…" while the cart is read and "Still signed out" (and the like) when it ends the
same, until the next press or a change; no timer. A job the helper doesn't pick up drops Shop's Safeway controls,
and the Safeway rows become a plain checklist. What the helper is doing (Nov 23, Sam: "some sort of status
message saying what the app is doing as it goes"): at each step of a job it sends Simmer a short key and its time
(fire and forget, a 3 s limit, never slowing the job); `noteStep` keeps `step`, `stepAt` and the job's own step list
(the newest 30) without touching its status or `updated`. `waitForJob` reads every 300 ms and also answers when the
step changes from the one the asker has (`since`, its last `stepAt`), so each step reaches the phone through the same
wait, with no timer. The words (`lib/steps.ts`) show where she's waiting, in place of what was there: Shop's status line
beside Check out while the cart is read, the checkout sheet's reading, test run and placing, the store and card
reading in Settings, and Find's loading row. Something is always said while busy (Nov 24, Sam: "status messages don't
always show when something is happening with checkout"): each of the checkout sheet's waits (`CheckoutWait`: the times,
a day's times, a reading, Face ID, the test run, placing) has its own words for when the helper hasn't said a step (queued
or behind another job, before its first step) and while the phone waits on Simmer itself ("Checking with Face ID…" while
Face ID is asked and approved, "Starting the test run…", "Placing the order…"); `waitWords` picks them, and each wait
starts with `follow`, which drops the last wait's step, so a step never outlives its wait. Shop's status says "Looking…"
while the cart is read before the helper's first step and after its last (`cartReadWords`), never blank beside a greyed
Check out. `lib/steps.test.ts` checks that every step key in extension-src/safeway.js has words. When Simmer has VAPID keys, queuing a job also sends the helper an empty Web Push so it starts at
once (`lib/push.ts`). When Safeway's cart page reads empty, the helper reads the Purchases page (Online) too, and an
order placed since the cart was filled takes the cart's things off the list (`finishJob` in `lib/jobs.ts`). Mark the Safeway cart bought takes what's in the cart off the list and empties the cart. Simmer may be
framed only by itself and by the helper's panel (`frame-ancestors` in `next.config.ts`); framed there, it takes the
passcode by message from its parent, only from a Chrome helper page, never from the address.

## Lessons from Head Out (keep these)

- **Dates by the calendar.** Never add 24 hours to get tomorrow: on the nights the clocks change it's wrong. Use
  `addDays`/`dateIn`. Use `hourCycle: "h23"` (some browsers write midnight as 24). The household's time zone is `TZ`.
- **Updates while the app is open.** An iPhone can keep the app in memory for days. When it comes back to the front on a
  screen at rest, it checks `/api/version` (at most once a minute) and reloads into a new build, returning to the same
  screen. Add new screens to `atRest()` in `App.tsx` (and `here.current.resting`) only if a reload there loses nothing.
- **Waits.** No spinners and no "Saving…": a tap shows its result at once and saves behind it (taps on a quantity go to
  Safeway as one change when the last is done), a slow first read shimmers, and a Safeway job is followed by a request the
  server answers when it's done or after about 20 s. Nothing in the app or the helper runs on a timer or polls: it loads
  on open, on return, after a change, or when a push says so (Sam, Nov 11).
- **Offline.** The shell is cached; data saved on the phone (the list, recipes and plan) still shows. Coming back online reloads
  what's needed. `localStorage` reads and writes are always wrapped in try/catch.
- **Wrong passcode says so.** The passcode screen shows it as the alert; the button waits for a passcode.
- **Lists built from choices go stale.** If the choices behind a list change, clear it, so tabs and swipes don't bring
  back results for old choices.
- **Swipes inside a sheet stay in the sheet.**
- **Test at iPhone size (390×844, also 375), light and dark, at clock edges** (just after midnight, late evening, the
  clock-change nights), offline then online, slow and failed requests, and double taps. In headless Chrome with mobile
  emulation, `dblclick` doesn't tap and two simultaneous taps become one two-finger touch: tap twice in sequence instead.

## Standing preferences

- No technical words in anything a person sees: no "Gemini", "Google", "Sheet", "tab", "web", "API".
- No device names in anything a person sees either: not "iPhone", "iPad" or "phone". Say "saved", "here" or "your
  settings" instead. Where a device must be named (Face ID on more than one, in Settings → Ordering), it's "device"
  (Sam, Nov 24: "Add this device?", "Approve a new device?").
- No scheduled background jobs, and no timers, polling, intervals or alarms in the app or the helper (Sam, Nov 11). Work
  happens while someone is using the app (or right after a response, with `after()`), and screens load on open, on
  return, after a change, or when a push says so.
- A long press's hold threshold is the one timer (Sam, Nov 24): Feedback's half-second hold on Settings, one timeout per press.
- Every tap responds at once and saves behind it; risky actions ask first (a confirm, never an Undo); no note or info bars
  that move the page (problems are an alert); controls are plain and user-driven, never clever automatic ones.
- No maintenance screens in the app. Data is changed in the app; the Sheet is only an export.
- Secrets live only in Vercel and on Sam's Mac. Never print them, never commit them.
- Commits and PRs never name the AI model.

## Running it

- **After each merge into dev, agents open hosted Dev (https://simmer-dev-morales.vercel.app; simmer-test.vercel.app answers "not found" as of Dec 4) in the built-in browser at phone size (375×812), screenshot it,
  and fix anything plainly wrong before telling Sam it's ready.** Sam signs in to Dev there once; agents never type or
  read the passcode.
- **At the start of each feedback round**, give Dev the household's real data: `node scripts/copy-prod-to-dev.mjs`
  (shows what it would copy and leave), then `--apply`. It reads Prod with the read-only Redis token, writes only
  `simmer-test:` keys, backs up Dev's tabs first (put back with `scripts/restore.mjs`), and copies only the household's
  tabs and product details: Dev keeps its own ordering settings, store and card, Face ID, Safeway sign-in, cart copy,
  helper, checkout state, lockouts, errors, feedback and backups. A new key stays Dev's until it's added to the script.
- `npm run dev` for local work (no Redis needed: it starts from the samples in `data/`, kept in memory until it stops).
- `npm test` (vitest), `npm run lint`, `npx tsc --noEmit`.
- Browser smoke test (any day, sample data; behaviour once at phone size, layout in phone light, phone dark and one
  1000 px wide run): start a server with `HOUSEHOLD_PASSCODE=test123` and blank Redis and Google settings (e.g.
  `npx next start -p 3202`), then `URL=http://localhost:3202/ node scripts/smoke.cjs`. With three servers (3202–3204)
  and `URL=http://localhost:3202/,http://localhost:3203/,http://localhost:3204/` the three setups run at once (about 40 s
  in place of two minutes), as CI does. It has no fixed pauses: each step waits for what it stands for, with a limit;
  the few timed waits left measure something on purpose and say so.
- **Shipping** a feature branch to Dev: `node scripts/ship.mjs --title "…" --body <file>`.
  It pushes the branch (never forced), opens its pull request into `dev` if there's none, waits for the "check" run on the pushed
  commit to appear and pass (stops on a failure), merges it with a merge commit into `dev`, checks out and pulls `dev`
  (fast-forward only; from a worktree it only fetches), waits for Vercel's preview deployment of that commit to be Ready, and runs
  `scripts/release-helper.mjs dev` when origin/dev's helper version differs from `extension-dev/`'s (Dev's loaded copy; from a worktree, which has
  no `extension-dev/`, it says so and leaves it). Each step prints its time. Prod only moves via `--promote` below.
- **Promoting Dev to Prod** (Dec 2): `node scripts/ship.mjs --promote`, run from the main checkout (it needs `.vercel/`
  and `extension/`); `--dry-run` does the checks and prints the pull request it would open, then stops. Dev (the `dev`
  branch, data prefix `simmer-test`) is where changes land first; Prod (`main`) is the household's. In order:
  1. It refuses unless origin/dev's checkout fingerprint (`src/lib/checkout-print.json` on dev) is among Dev's passed
     test runs (`simmer-test:checkout-dry-passed`, read through `vercel env pull --environment=preview --git-branch=dev`
     with the prefix put in, since Vercel hides it; the file is deleted as it's read). Missing, it says to do a test run
     in Simmer Dev first. It also stops if dev has nothing of its own since main, or GitHub is set to delete merged branches.
  2. It opens one pull request with head `dev` and base `main` (or uses the open one, only if its head is the dev that
     was checked), the body listing dev's commits since main, merges aside.
  3. It waits for the "check" on that commit, merges with a merge commit of exactly that commit, and never deletes dev.
  4. It moves dev up to the merge commit (a fast-forward push, never forced), so the two stay level; if dev moved
     meanwhile it says to merge main into dev by hand. Then it waits for Vercel's production deployment of the merge
     commit to be Ready.
  5. It runs `scripts/release-helper.mjs` when the helper's version changed.
  6. It prints what's left by hand, in the Prod Chrome profile: press reload on Simmer in chrome://extensions (if the
     helper was released), reload Simmer, check Prod's Shop, and, if the checkout fingerprint changed, do a Prod test
     run before the next order.
- After changing `public/icon.svg`: `npm run icons`.

## Setting up production

1. The shared Upstash Redis database (`KV_REST_API_URL` and `KV_REST_API_TOKEN`, or the `UPSTASH_REDIS_REST_*` names),
   with a **Profile** tab's rows (`who, type, value`; see `data/profile.csv`).
2. A Vercel project linked to this repo, with `HOUSEHOLD_PASSCODE`, `GEMINI_API_KEY` and the Redis pair (see
   `.env.example`). Optional: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (wakes the Safeway helper by push),
   `CHECKOUT_ENABLED=on` (lets real orders through; docs/CHECKOUT.md), and `GOOGLE_SERVICE_ACCOUNT_JSON` only for the
   export to a Google Sheet.
   These are secrets: they stay in Vercel (ideally as shared variables linked to every app), never in code, because code
   is copied everywhere and git keeps every version forever. The export Sheet's id isn't a secret, so it lives in code.

## Production

Safety that runs on events, never on a schedule, and shows nothing on screen (Nov 19). The pieces are in `src/lib/ops/`.

- **Routes** share one wrapper (`ops/route.ts`): `api(handler)` checks the passcode, answers a failure the usual way
  (an `AppError` as written with 400, anything else `friendly()`'s "try again" with 502) and marks answers no-store;
  `body`, `clean` and `refuse` replace the helpers each route used to copy.
- **Wrong passcodes** (`ops/lockout.ts`): twenty different wrong passcodes from one address (an IPv6 one by its /64)
  within 15 minutes and that address gets 429 "Too many wrong passcodes. Try again in a few minutes." for 15 minutes,
  even with the right one; the app shows it as the alert and never signs out (only a 401 does). Each attempt is counted
  and judged in one Redis step, so a burst can't have more than twenty guesses judged. The same wrong one again counts
  once (a saved passcode that changed). A phone that has signed in before carries a device proof (HttpOnly cookie
  `sm_device`, a keyed hash of the passcode) and is let in with the right passcode even while its address is turned
  down. Keys `${NS}:lock:<address>…`, all with an expiry.
- **Daily caps** (`ops/caps.ts`): 200 recipe readings and 2000 filings a day (the household's day), counted under
  `${NS}:cap:<kind>:<date>` and gone after two days. A reading past the cap gets a plain "try again tomorrow". A request counts once, however many readings it makes.
- **Errors reach the owner** (`ops/errors.ts`, `src/instrumentation.ts`): unexpected failures (the ones people see as
  "try again", and anything a route or page throws) go to the newest 200 in `${NS}:errors`: route path, message (the
  passcode, emails, long numbers and link queries taken out; for a reply that didn't read or Gemini's failures only the
  kind and status), digest and time; never a request body. Read them with `vercel env pull /tmp/simmer.env
  --environment=production && node scripts/errors.mjs /tmp/simmer.env` (the file is deleted as it's read).
- **Feedback** (Nov 24): each Send is one entry at the front of `${NS}:feedback` (the newest 500 kept; `ops/feedback.ts`,
  `/api/feedback` through `api()`): the time, the words, the release, the tab, the screens, the open sheets and pop-ups
  with what they showed, Shop's and Safeway's state, the last few alerts, online, theme, size and the browser's own
  description, plus the server's side: the release live, the helper's last check-in and version, and whether ordering is
  on in Settings and on the server. Never the passcode, a card number, the limit, store or Face ID: ordering's pop-ups
  (Place order's confirm, Settings → Ordering's) are `private`, so only their titles are noted (Nov 24). Read with `vercel
  env pull /tmp/simmer.env --environment=production && node scripts/feedback.mjs /tmp/simmer.env [N]` (newest first,
  default 10; the file is deleted as it's read).
- **The helper's state** (read-only, Nov 23): `vercel env pull /tmp/simmer.env --environment=production && node
  scripts/helper-status.mjs /tmp/simmer.env [N]` prints the helper's check-in (version against the one Simmer ships, when,
  panel open), the open jobs, the last N jobs (default 15: kind, status, when, how long, a short result: errors, stops,
  signed in or not, Pickup, how many products; no product names or addresses), how long each kind of job takes from
  `${NS}:job-times` (count, median, max, failures by reason, and since Nov 23 the median seconds in each step by kind,
  from each row's `st`, `start` being queued until the first step; the last 500 finished jobs, kept 90 days, written
  by `finishJob`), and whether this checkout's fingerprint (`src/lib/checkout-print.json`) is among the passed test runs.
  For Dev, pull `--environment=preview --git-branch=dev` and put `SIMMER_DATA_PREFIX=<dev-prefix>` in front: Vercel
  hides that value, so the pulled file has it empty, and the scripts refuse rather than read the household's data
  (Dec 1). Every ops script reading a pulled file (`scripts/ops-env.mjs`) does the same.
- **Backups** (`ops/backup.ts`): New plan, starting the plan over, and Done shopping each keep the tabs as they were
  before the change (read just before it, written once the answer has gone): one key per tab,
  `${NS}:backup:<ISO time>:<tab>`, and an index `${NS}:backup:<ISO time>` written last. The newest 7 are kept, older
  ones deleted entirely; a tab too big for one request is left out (and logged), never the whole backup; the Checkout
  tabs are never copied. Put one back by hand only: `node scripts/restore.mjs <env file>` lists them, `… <time | latest>`
  shows what would change, `--apply` writes every tab and counts up its version in one EVAL.
- **Checks on GitHub** (`.github/workflows/check.yml`): every pull request runs types, lint, tests, a
  production build, the browser smoke test against `next start`, and the headless extension end-to-end test (`scripts/extension-test.mjs`) against stand-in Safeway pages (sample data, test passcode, no Redis, no secrets). Playwright is
  installed outside the project in CI and found through `NODE_PATH`, as on the Mac, so it isn't a dependency. Quick
  (Nov 23): node_modules is kept between runs by the lock file and Node version (npm ci only when either changes),
  Playwright and its Chromium by Playwright's version (Chromium's system libraries installed only if the runner lacks
  one), and Next's build cache; types, lint and tests run side by side, each one's output shown whole; the smoke test's
  three setups run side by side, one `next start` each (3202–3204), so their data never mixes.
- **Checks for a helper change** (Nov 23, Sam: "be efficient with tests. And intelligent. Not too much or little."): one
  command, `npm run helper-check` (`scripts/helper-check.mjs`), about a minute. First the helper's decisions, fast
  (`src/helper/helper.test.mjs`, also in `npm test` and CI): the helper's own files, loaded unchanged as text, against a
  stand-in Chrome and Safeway (`src/helper/world.mjs`) on a fake clock, so the 8 s signed-out hold, the page limits and
  Safeway's slow or misbehaving pages take milliseconds. Then page.js on saved copies of Safeway's real pages
  (`scripts/real-pages-test.mjs`, Sam's Mac only), then a short end-to-end run with a real Chrome and Simmer
  (`scripts/extension-test.mjs`): only the wiring, what was seen go wrong live, and checkout's protections. Simmer is built
  once. Every check runs once, with no repeats: a case that passes only on a second try is a bug to fix. A new decision in
  the helper gets its fast check; the end-to-end run grows only for wiring a fake Chrome can't show.
