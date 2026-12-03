# Simmer (the Chrome helper)

Simmer's Shop tab searches Safeway (Find) and changes the Safeway cart, but Safeway can only be reached from a real
browser where Robin is signed in. This helper is that browser's hands: in Chrome on a computer, it does Simmer's small
Safeway jobs on safeway.com and reports back. It never types a password, a code or a card detail; signed out, it signs
Sam in through Google once by pressing, never typing (26.11.24.2). It goes through checkout
only when Simmer's Check out asks (docs/CHECKOUT.md), and its one press that orders, Place Order, is made only for an
order Face ID approved, once, when the page says exactly what was approved.

## How it works (1.0; 1.2 adds the cart page; 1.3 the Purchases page and push; since 26.11.12 checkout)

- **In front for Google, at the sign-in service's real host (26.12.2.3).** Matt's cold start on 26.12.2.2, Dec 3, the
  Safeway tab behind: still "Google asked for more" after 31 s, with no "service" step, so the tab never reached a host
  the helper knew. Safeway's live page settings (`initOktaConfig`) send sign-in to `ciam.albertsons.com`, the same
  service under Albertsons' own name; `albertsons.okta.com` is only in its code. Both are now read (`PAGE.google.service`,
  a list). The job right after, the tab in front, went through Google in 6.5 s, so (Matt: "foreground the tab") once
  the tab is on Google, before the account press, it's made the tab in front of its window, and its window focused
  only if the page still says it's hidden; after the hop back, whatever came of it, the tab that was in front is put
  back if the Safeway tab is still the one in front; a window it focused is minimized again, or the Chrome window that had
  the focus gets it back, while it still has it (review). Step `forward` in the job's record. Never for anything else.
- **Safeway's sign-in service may be read, and is waited on (26.12.2.2).** Matt's two cold starts on Dev, Dec 2: Sam's
  account was pressed on Google, then the tab sat on Safeway's sign-in service ("Albertsons B2C IDP - Sign In") in the
  background past the 30 s wait; the helper had no permission to read that host and said "Google asked for more".
  Matt chose the fix: a host permission for that one host, `albertsons.okta.com` (`PAGE.google.service`), read only,
  never pressed or typed on, the tab never brought forward. The tab landing there now gets 30 s more; still there,
  the job is signed out with "sign-in service didn't finish" and what the page shows (`service`: title, path, whether
  the tab is shown, headings, buttons, field count, first words, addresses blanked). A new host permission changes the
  checkout fingerprint, so this needs a test run.
- **A sign-in Safeway does by itself is read in the same job (26.12.2.1).** Matt's cold start on Dev, Dec 2: the cart
  page showed Sign In for the whole hold, then Safeway's sign-in page signed him in by itself and sent the tab home
  (its sign-in service still knew him; Google wasn't used). 26.12.2 read the page again only after a Pickup switch it
  had put off, so the job said signed out and the next one, 2 s later, signed in. Now Safeway's sign-in page sending
  the tab home always means the job runs once more, signed in. Simmer also lets a second cart read join one already
  being read (the phone reloading into a newer version had asked twice).
- **Fewer pages getting Safeway ready; Pickup switched in every state with the store known (26.12.2).** Matt, Dec 2:
  "do i still have to manually select pickup? I also see pages loading multiple times … does it work well from a cold
  start?" Counted on the stand-in Safeway (`src/helper/pages.test.mjs`, every page 1.2 s; `SHOW_PAGES=1` prints the
  table): a cold start signed out went from 19 pages and 26 s to 10 and 15 s, Pickup forgotten from 6 and 8 s to 3 and
  5 s, all set from 2 to 1. A new Safeway tab opens blank, so Safeway's home page no longer loads first (a product job on
  a blank tab goes there first). Sent home with Safeway's note saying a signed-in customer with Pickup not chosen, the
  switch is made at once, on the home page Safeway sent the tab to, instead of opening the page a second time first.
  While the job may still sign in through Google and nothing says signed in, Safeway's sign-in page is asked first (it
  sends a signed-in tab home), and the job then runs once more, switching at once if sent away; before, a signed-out
  start switched as a guest, opened the cart twice more, signed in, and switched again. A switch that pressed nothing
  doesn't reopen the page. Getting ready also switches on a cart page that stays put with no Checkout while the note
  says Pickup not chosen (Dec 1's case; it stopped "no button to press"). A new tab that a job left blank is used again
  by the next job, and one switch per job counts the job's run after Google too (review). Costs: the Nov 24 case (signed in, Pickup forgotten, a note that isn't a customer's) takes one page more (the
  sign-in page). Every step message is still told. Shared with checkout and Pickup switching: the independent review and
  a test run.
- **Remove on an out-of-stock product (26.12.1.2).** Matt, Dec 2: "lets add support for out of stock. remove only."
  On Shop, a cart thing Safeway is out of has one control, Remove, which asks first; then it's gone from Shop at once and
  a `setQty` job to 0 (from the cart page) follows. Such a row has no − / +, only Safeway's own Remove, read on the real
  Dev cart page Dec 2: a `role=button` span "Remove" with "unavailable item <name> from cart" for screen readers. page.js
  presses it once, and only when it's the row's one such button, names this product and sits inside the cart's own list;
  otherwise nothing is pressed (`no-remove`). Taking the cart's last thing out may ask "Are you sure?", answered yes as
  for −. Any other number for such a product presses nothing. All inside `setQty` (not-checkout): the checkout
  fingerprint is unchanged, so no test run or review is needed for it.
- **Out of stock in the cart; Pickup already chosen presses nothing (26.12.1.1).** Dec 2, the Dev cart held one product,
  out of stock, and every cart read said "didn't load" (the page's title "Full Cart", no products, no "cart is empty"),
  and one in between said Pickup not chosen. A cart row Safeway can't fill has no Add and no + / −, and the helper only
  counted rows with them. Now a row inside the cart page's own list (`PAGE.cartItems.cartList`) with a piece of its
  words saying it can't be had, whole (`PAGE.unavailable`: "Out of Stock", "This item is out of stock" and the like),
  counts as in the cart with Safeway's words (`unavailable`); a page without that list marks nothing so. Simmer keeps
  the words on the line, shows them in place of the price on Shop with no + / −, leaves the product out of the total
  and the order's highlights, and doesn't mark it bought after an order. A row still being built (no Add, no + / −, no
  such words) holds the answer, so lines aren't dropped mid-build. A cart page that still never settles says how each
  product row reads in the job's record (`why`: its number, Add or not, + / − or not, the start of its words, only from
  inside the cart's list). And the Pickup switch presses nothing at all when Safeway's note says Pickup (Dec 2); without
  the note it may open and close the box but never presses a store already "Selected", as before. Shared with checkout
  and Pickup switching: the independent review (Dec 2; its six findings fixed) and a test run.
- **A page that stays put and never settles is judged by Safeway's note (26.12.1).** Dec 1, after Matt signed in to a
  new Dev Safeway account by hand, three cart reads in a row (15:26, 15:41, 16:52 UTC) each watched the cart page its
  full 10 s and said "didn't load": Safeway kept the tab on the cart address, showed no Sign In, no products and no
  "cart is empty", and the record said nothing more. Simmer kept saying signed out from a read an hour before. Now a
  products watch that gives up answers what the page last showed, and when Safeway's session note says a signed-in
  customer with Pickup not chosen, the helper switches to Pickup once at the household's store (the same three presses
  as when Safeway sends the page home) and opens the page again; not taken, or no store known, it's `noPickup` ("Choose
  Pickup on Safeway"). Otherwise it's "didn't load" as before, and the job's record (`why`) says where the page was,
  whether a Sign In showed, what the note says, and the start of any box and of the page's words; a cart read that
  looked signed in that way (`looked: "in"`) takes away Simmer's "signed out", nothing else. Shared with checkout and
  Pickup switching, so this needs the independent review and a test run.

- **Reads a product's details (26.11.30).** Matt, Dec 1: "let's not open full details until the user taps a button".
  Safeway's bot check turns Simmer's server away from product pages, so a `product` job, queued only when More details
  is tapped on Simmer's details sheet, fetches the product's page from inside the Safeway tab (same site, its cookies),
  without moving the tab or pressing anything, and sends back only the page's product data and its summary for search
  engines; Simmer reads and keeps them. Runs even while the tab waits on the sign-in page (the page is public). Its
  function is marked `not-checkout`; the one line that sends a `product` job to it isn't, so this release needs one
  test run.

- **The box's Pickup tab is waited for (26.11.24.5).** Nov 25 live, 26.11.24.4 stopped "no pickup tab": Safeway shows
  its Delivery-or-Pickup box first and builds its tabs inside it a moment later (seen live: the box at 0.2 s, the Pickup
  tab at 0.4 s), and the switch looked for the tab the moment the box showed. Now the one Pickup tab is watched for too,
  up to `PAGE.pickupBox.wait`. Same presses.
- **In Store is switched to Pickup (26.11.24.4).** Nov 25 live, Robin's account set to In Store: cart reads were sent
  home, and the Pickup switch gave up in 0.2 s because it looked before Safeway had built the header's button on the
  just-opened home page. Now it waits for the home page to load, then watches for the one button, the box, and the
  Pickup tab's own pane holding the household's card (each up to `PAGE.pickupBox.wait`), and presses the same three
  controls as before (Sam, Nov 25: In Store gets switched too). When it doesn't take, why goes in the job's record
  (`pickup`).
- **A take-out sticks (26.11.24.3).** Nov 24 evening, 4 of 9 take-outs on the cart page failed: each pressed − 0.7–1.3 s
  after the cart page finished loading, and Safeway still had 1 after 17–35 s (every press 2.5 s or more after a load
  took). Now, before the first + or −, the product's part of the page is watched until the page is 4 s old and that
  part has been still for 1 s (at most the step's limit; an older, still page is pressed at once). And a − toward
  taking it out that Safeway doesn't take, the count unchanged and the product still there, is pressed once more on
  its control as read then, once per job; only toward 0, which a second − can't pass (a + or − toward another count
  that doesn't take ends as before, since a page showing an old count could take a second press past it). Only the
  same − / + on the same product; quantities only, so no test run.
- **Signs Sam in through Google when Safeway has signed out (26.11.24.2).** Nov 23–24 Safeway signed out twice in
  about 12 hours, and Sam never wants to touch Safeway. Sam, Nov 24, approving these presses: "Yes build it". A search,
  cart read or Add that finds Safeway signed out, when Simmer sent the Google account to use (`job.google`, set in
  Simmer's Settings → Safeway sign-in, else Vercel's SAFEWAY_GOOGLE; none sent, none tried), goes to Safeway's sign-in page and presses its one "Sign in with
  Google" (its one Sign In first if the box isn't showing). Safeway's own page sets the tab's address to its sign-in
  service, which goes on to Google in the same tab: no window opens (read from Safeway's saved script, Nov 24), so the
  helper may press on accounts.google.com (a new host permission). There `google.js` presses the one account in
  "Choose an account" whose address is exactly that one, and Google sends the tab back to Safeway; the job then runs
  once more. Google asking for a password, a code, anything typed, a consent screen or a check that it's a person, or
  the account not listed exactly once: nothing pressed there, and the tab waits on Safeway's sign-in page as before,
  with why kept in the job's record (the phone says "Signed out" as before). One try per job; the look after parking
  is a job too, so at most two tries before the sign-in page is left alone. Never in checkout jobs, never placing.
  Settled from saved pages only: whether Google adds a check for these presses, and whether it asks for a password on
  this route (Safeway asks its sign-in service for a fresh sign-in), show only on the first live sign-out.
- **Pickup tried whenever Safeway sends the cart home; the redirect seen at once (26.11.24.1).** Nov 24: Sam signed in
  again, Safeway had forgotten Pickup, its note didn't say "customer", and the helper said signed out, after about 40 s,
  because each look sat out a watch's whole limit while Safeway had already redirected. Now a page that has already
  landed on Safeway's home or sign-in page counts as sent away without watching, and sent away twice with the
  household's store known, the helper tries Pickup first, whatever the note says. Signed out for real, the cart still
  goes home after it and that's said as before.
- **Jobs.** Simmer queues a job (`/api/safeway/jobs`): `search` (a search's products with picture, name, price and
  whether each is in the cart), `setQty` (press Add / + / − on a product until the cart holds that many; 0 takes it
  out), `cart` (1.2: show Safeway's cart page in the Safeway tab, and read it), and `sample` / `snapshot` (a short
  account of a page, to learn how Safeway builds it; `on: "cart"` for the cart page). A `setQty` for something already in the
  cart is done on Safeway's cart page first (where the product is listed), then by searching Simmer's words, other words,
  and the product's name; Simmer asks for that from Shop's rows and from Find alike (Simmer, Nov 19: a − from the search page
  found nothing). A new Add is made on the search page the Safeway tab is already showing when it's that search (1.2.5),
  with no reload. Long names Safeway shortens on screen ("…") are read whole from the product's buttons.
  Safeway loads pictures as they're scrolled to, so a picture further down is read from its `data-src`; Safeway can
  say "No search results" for a moment while its page builds, so that only counts once it has held for a few seconds. The background
  (`background.js`) has no timers (26.11.11): it looks for jobs when Simmer pushes it one, when Chrome starts, and when
  the panel opens, works until none are left, and stops. It does each job in a Safeway tab (`safeway.js`): one
  already open (in the panel's window when it's open), or a new one behind; it's brought to the front only for Google's sign-in (26.12.2.3).
- **Says what it's doing as it goes (26.11.24).** Nov 23, Sam: "some sort of status message saying what the app is
  doing as it goes". At each step of a job (opening the cart or a search, waiting for Safeway, choosing Pickup, adding,
  pressing Checkout, reading pickup times, a day's times, choosing the time, setting the bags, reading the order,
  checking before Place Order, waiting for Safeway to confirm, reading the Purchases page) the helper tells Simmer a short
  key and its time (`step`, op "step"). Fire and forget: never awaited, given up after 3 s, a failure dropped, the same
  step twice in a row told once, so it can never fail or slow a job. A read-only message to Simmer: it presses nothing.
  Simmer keeps the steps on the job, shows them in words on the phone, and keeps seconds per step. Checkout reports its
  steps too, so this needs a test run.
- **Places the order (26.11.14.7; waits for Place Order to turn on, 26.11.16; reads the confirmation once it fills in, 26.11.18.1).**
  A `checkoutPlace` job, only for an order Face ID approved: it reads Safeway's cart page first (exactly the approved
  products and counts), goes through checkout to exactly the approved time, waits (watching the page, 15 s at most) for
  Place Order to turn on, and presses it once, only when the page, read again right there, shows the approved total, item
  count, card, store, time and bags, no card detail asked for, exactly one enabled "Place Order", and the approval's 2
  minutes haven't run out. Then it reads the page it lands on (its order number or confirmation words, and the address the
  tab moved to) for Simmer to judge. It never presses again, whatever comes back.
- **Switches Safeway to Pickup itself (26.11.23.5).** Nov 23, Sam: "i want this process to be automated. ideally i never
  touch safeway while building testing or running." Signed in with Pickup not chosen, or set to delivery, the helper
  opens Safeway's Delivery/Pickup box on its home page, chooses Pickup, and presses Select on the one store card whose
  street is the household's (the store checkout learned, sent by Simmer with each job), once per job, then carries on.
  Placing never switches. Built against the real box (safeway/pickup box.html); real-pages-test checks it presses only
  that Select. See docs/CHECKOUT.md.
- **Signed in with Pickup not chosen, and delivery, said as such (26.11.23.4).** Nov 23, after Sam signed in again
  Safeway had forgotten Pickup, sent every page home (the cart too, with a "Please Select Delivery or Pickup" box), and
  the helper said signed out. Safeway keeps a session note the page can read (`PAGE.session`: a cookie whose userType
  was "C", a signed-in customer, and preference "Dug", pickup; what it holds otherwise isn't seen). A search, cart read
  or Add sent home twice reads it: signed in with a choice that isn't pickup is `noPickup` ("no-pickup" for an Add),
  and the tab stays where Safeway put it, not on the sign-in page; Simmer says "Choose Pickup on Safeway". Missing,
  unreadable, or any other user: signed out, as before. Checkout (Simmer orders pickup only) stops, before any press,
  "no pickup chosen" when the cart is sent home that way, and "delivery" when the note names another choice or the
  checkout page names delivery and no pickup (it said "pickup times couldn't be reopened"). The mode is never switched
  by the helper. Shared with checkout, so this needs a test run.
- **Signed out when Safeway sends its pages home (26.11.23.3).** Nov 23, Safeway's sign-in ran out on the Mac: signed
  out, Safeway sends its cart address to its home page, which shows the name it remembers and no Sign In (its Sign In
  links and its Session Expired box are there, hidden, as on every page). 26.11.23.2 watched that page for the cart,
  opened the cart again, and said "didn't load", twice, about 47 s each. Now a search or cart read that lands on
  Safeway's home page or its sign-in page instead of the page asked for is told at once; it's opened once more (a real
  detour while signed in still gets its second try), and sent there again it's signed out, so the tab waits on the
  sign-in page as before. Shared with checkout (placing reads the cart the same way), so this needs a test run.
- **Hardened against a misbehaving Safeway (26.11.23.2).** Tested offline against saved copies of Safeway's real pages
  (`scripts/real-pages-test.mjs`) and against a stand-in Safeway that misbehaves on purpose (`scripts/extension-test.mjs`).
  What changed: a search or cart read answers the page exactly as the watch read it when it decided (products, "none"
  held, or Sign In held), and a page that never finishes building is "didn't load", never an empty search, an empty cart
  or a sign-out caught in passing; a page Safeway takes elsewhere while it builds is opened once more; a page load is
  waited for only once Chrome has started loading it (a load already under way finishing was taken as the new page);
  the cart count reads only short labels (the real cart page's whole-cart label held the store's street number); Add,
  + and − are told by their first words (a product named "… Plus" could make its Decrease look like +; one named "…
  Notes" lost its Add); a product further down whose buttons Safeway hasn't built yet is scrolled to; Safeway's boxes
  are read only in the words they show. And the helper tells Simmer which reports it still holds when it asks for work,
  so a job Chrome stopped it in the middle of is said at once ("lost", never done again) instead of after five minutes.
  Shared with checkout, so this needs a test run.
- **An Add Safeway won't take says why (26.11.23.1).** Nov 23, an Add on a real tile left it as it was for 10 s, twice, and the phone heard only 0. Safeway's search page keeps a "Session Expired" box and a "Sorry, we're having issues" box ready for an Add it won't take (`addProblem`): one that shows after the Add now ends the wait, Session Expired counts as signed out, and anything else comes to the phone in Safeway's own words (or "nothing changed on its page"). Nothing on the box is pressed. And a sign-out can be wrong (Safeway's own sign-in page sends a signed-in tab on to its home page): the first search, cart read or Add after the helper parks the tab on the sign-in page looks at Safeway once more, unless a field there has the focus; signed out again, the tab stays there until Sam signs in. That's shared with checkout, so this needs a test run.
- **Signed out only when it stays (26.11.23).** Safeway shows Sign In for a moment while a page builds, and right after the computer woke (Nov 21 and 23) one cart read said signed out, the helper opened the sign-in page, and the next read said signed in. Signed out now counts only once Sign In has stayed for 8 s (`signedOutHold`). Checkout reads the cart the same way, so this needs a test run.
- **Never stuck on one job (26.11.21).** Every step on the Safeway page has a time limit, and a page check that throws counts as "not yet", so one page that never answers can't hold the helper and leave every later job "not answering" (Nov 21: a cart read hung for 10 minutes).
- **Asks before pressing, keeps its reports, no pauses left (26.11.19).** Right before Place Order it asks Simmer
  "may I press?" (`press`), and presses only on a yes; Simmer then never calls that order failed. It holds to the earlier
  of the approval's deadline and the time Simmer said was left when it handed the job over. A report that can't be sent
  is kept and sent again at the next check. Every wait that looked again and again (products, the cart, the Purchases
  page, a quantity change, the bags switch, the total settling, the checkout look) now watches the page, its shadow layers
  too, at most every 50 ms, with one limit each; the checkout look follows the same events as Get ready. No pause between
  checkout jobs. Gone: the bags read-out, the unused Add action, and the "alarms" permission.
- **Tighter checkout fingerprint (26.11.18.2).** The cart read placing uses is no longer marked, page.js's marked actions come after every checkout action, and placing reports the address the tab moved to (`landed`).
- **A test run only when checkout changes (26.11.18.1).** Parts checkout never uses are marked `not-checkout`; a change anywhere else changes the checkout fingerprint and Simmer asks for a test run before ordering (docs/CHECKOUT.md).
- **Faster + and a full confirmation read (26.11.18.1).** A + from one no longer waits 3 s for a remove question; after Place Order the confirmation page is read once its words fill in.
- **A plain description (26.11.18).** Chrome shows "Finds groceries and fills your Safeway cart for Simmer."
- **Opens the sign-in page when signed out (26.11.17.1).** When Safeway says Sam is signed out, the Safeway tab goes to
  Safeway's sign-in page and waits there; jobs leave it alone until he has signed in. It never types or presses anything.
- **Opens its own window (26.11.17).** With Chrome running but every window closed, a job opens a Safeway window
  without taking the focus (until then each job failed with "No current window").
- **Did the order go through? (1.3)** When the cart page says "Your shopping cart is empty." and Simmer's copy of the
  cart had something in it, the helper opens Safeway's Purchases page (`PAGE.orders.path`), presses its **Online** tab,
  reads it, and goes back to the cart page. Simmer decides: an order listed with a date on or after the day the cart was
  last filled means it went through (the cart's things come off the Safeway list, the trip is recorded); "You have no
  orders placed within the last 90 days." means the cart only emptied (Simmer's copy empties, the list stays). The
  page's words are kept in the job's result, so the first real order shows whether `PAGE.orders` reads it right.
- **Woken by push (1.3).** When Simmer has VAPID keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` in
  Vercel), the helper subscribes to Web Push with Simmer's public key and sends Simmer the subscription (kept on the
  helper's check-in row); every queued job sends an empty push and the helper checks at once. Silent pushes need
  Chrome 121 or later and the `notifications` permission (Chrome requires it for push in an extension; nothing is ever
  shown). The push is how the helper hears of a job: without the keys, jobs wait until Chrome starts or the panel opens.
- **Not answering.** Simmer doesn't guess from when the helper last checked in. A job the helper doesn't pick up within
  20 seconds is given up, says so, and Shop turns the Safeway rows into a checklist for the rest of that visit.
- **Gets ready and test runs (26.11.13).** Asked for by Simmer's Check out: Checkout, Continue, Order info's Continue
  when it's there, the earliest free regular pickup time (or exactly the approved one, in a test run), the pickup step's
  Continue, then the final page read. Nothing in those presses Place Order (only placing does, above).
- **…and one pickup day (26.11.12.7).** On the checkout page, the look presses the first day not chosen yet, to see its
  windows, and reads them; never a time window. Order info's Continue is skipped when it's already done.
- **Notes the button's words before pressing (26.11.12.6).** Safeway's Continue turns into "Processing" once pressed.
- **…and Order info's Continue (26.11.12.5).** On the checkout page, the look presses the one button that says exactly
  "Continue", to open Pickup date & time, then reads; never Place Order.
- **…and Continue (26.11.12.4).** When Safeway's suggestions page comes after Checkout, the look presses its Continue
  (only that page, only a continue/checkout button, never an Add), and saves checkout-sounding buttons first.
- **The look presses Checkout (26.11.12.3).** Safeway's Checkout is a button, so the look presses that one button on the
  cart page (only a button whose words are all "checkout"/"safeway", only one), reads the review page, and stops.
- **Keeps its wake-up through updates (26.11.12.2).** Chrome drops the helper's push subscription when it reloads itself
  for a new version, so it now makes a new one whenever Chrome's isn't the one Simmer has; and a job it takes just as it
  reloads goes back for the reloaded helper.
- **A read-only look at checkout (26.11.12.1).** Asked for from Settings, it loads Safeway's cart and the checkout pages
  its links lead to, by address, and reads their words, links and buttons. It presses nothing and skips any link that sounds
  like ordering or paying (docs/CHECKOUT.md, phase 1).
- **Wakes from the panel, survives a closed window (26.11.12).** A job queued in the panel tells the helper at once (no
  wait for the push); a search whose panel window has closed uses any window; a failed wake-up subscription is reported
  to Simmer's logs.
- **Updates itself (26.11.11).** Each check-in, Simmer says which helper it ships. A helper older than that reloads
  itself once, which picks up the newer files if `node scripts/release-helper.mjs` has already put them in its folder (`extension/` or `extension-dev/`).
- **The panel is Simmer.** After the one-time setup (Simmer's address and the household passcode, kept on this computer
  only), the panel shows Simmer itself, opening on Shop. The passcode goes to Simmer by message, never in the address.
  So the computer and the phone are the same experience, and both go through the same jobs.
- **Most of it lives in Simmer.** Every job carries Simmer's page details (`PAGE` in `src/lib/safeway-helper.mjs`) and
  pace (`SETTINGS`), so a Safeway redesign or a change of pace is a Simmer deploy. What to search for, which product is
  the usual, the cart, the picks (with pictures) and every word on screen are Simmer's. Only a new kind of job needs
  the helper reloaded.

Why this shape: Safeway blocks automated browsers and has no way in for apps (see `docs/PLAN.md`, section 5). This runs
in her own Chrome, pressing Safeway's own buttons at a person's pace.

## Where it lives

The code is edited here, in `extension-src/`. Chrome never loads this folder. On the Safeway computer (Sam's Mac,
where this repo is checked out) Chrome loads a copy next to it, one per Chrome profile. Git ignores both copies, so
switching branches or a half-done edit never reaches a helper in use:

| Folder | Loaded by | Filled from | Command |
| --- | --- | --- | --- |
| `extension-src/` | nobody (edited here) | | |
| `extension/` | Prod's Chrome profile (the household Safeway account) | origin/main | `node scripts/release-helper.mjs` |
| `extension-dev/` | Simmer Dev's Chrome profile (the Dev Safeway account) | origin/dev | `node scripts/release-helper.mjs dev` |

The Prod copy is the one people use, so it keeps the plain name and shows as Simmer. The command gives the Dev copy's
manifest the name Simmer Dev and the DEV icon (public/icon-dev-192.png), so the two profiles can't be mixed up in
Chrome. Only that copy changes; extension-src/ and the checkout fingerprint (a hash of extension-src/) stay as they are.

After a helper change ships, run the command and press reload on Simmer in that profile's `chrome://extensions`.
Each profile keeps its helper's setup (Simmer's address and passcode) for as long as it loads the same folder. Other
computers use the zip below.

## Installing or updating it (once per computer)

Simmer knows the version it ships (`extension-src/manifest.json`) and the one that last checked in; when the computer's is
older, Find and Cart say so and link the zip. Bump the version here whenever the helper's files change: the release date as
YY.M.D, no leading zeros (26.11.10; a second release that day 26.11.10.1), as every Morales app does since Nov 10.

1. Get the helper: Simmer serves it at `/simmer-helper-v<version>.zip` (now `/simmer-helper-v26.11.24.5.zip`), rebuilt from this folder on every deploy
   (`scripts/zip-helper.mjs`), so it always matches Simmer. Opening the zip gives a folder named **Simmer**.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode** (top right). New install: **Load unpacked** and
   pick the folder. Update: put the new folder's contents in place of the old folder's, then press the reload arrow on
   **Simmer**'s card (it should say the version in `manifest.json`). Keeping the same folder keeps the setup.
3. Pin it (the puzzle-piece button, then the pin), click the Simmer button, and type Simmer's address and the passcode
   (once).
4. Sign in to Safeway in that Chrome, and leave Chrome open. Simmer's Find then works from the phone too.

## Files

- `manifest.json`, `background.js`: the helper; the toolbar button opens the panel, and the background does the jobs.
- `safeway.js`: doing one job in a Safeway tab.
- `page.js`: what runs inside safeway.com: reads the products on screen, presses Add / + / −, using Simmer's page details.
- `panel.html`, `panel.css`, `panel.js`: setup, then Simmer in a frame.
- `../src/helper/helper.test.mjs` (with `world.mjs`): the helper's decisions, fast. These files (page.js, safeway.js,
  background.js), loaded unchanged, run against a stand-in Chrome and Safeway on a fake clock: the signed-out hold, sent
  away once or twice, Pickup not chosen and delivery, "didn't load", Safeway's boxes and toast after an Add, + and − on
  awkward names, a checkout read caught mid-redirect, jobs in order, kept reports, a job lost when Chrome stops the
  helper, and the steps it tells Simmer (in order, for a cart read, a Pickup switch, getting ready and a test run, and
  a failing report changing nothing). About a second; part of `npm test` and the checks on GitHub.
- `../scripts/real-pages-test.mjs`: page.js's reading against saved copies of Safeway's real pages, offline, on Sam's Mac
  only (they're in `safeway/`, never committed; without it the script skips). Save a new copy (Chrome's "Save Page As…,
  complete") of a search, the cart and the empty cart when Safeway changes, and run it.
- `../scripts/extension-test.mjs`: the helper end to end in a real Chrome with a real local Simmer and a stand-in Safeway:
  setup and check-in, a search, an Add, −, a cart read, the background with the panel closed, signed out by Safeway's
  redirect, Pickup not chosen on Shop (Looking…, Still…), checkout to "ready" and never Place Order, a delivery stop with
  nothing pressed, the live check pressing nothing, and no framing. It can't tell whether the real Safeway pages still match.

**Testing a helper change:** `npm run helper-check` runs the three above in that order (Simmer built once, alongside),
about a minute, and prints each stage's time. Run it once: a check that passes only on a second try is a bug to fix, not
to run again. A new decision gets a fast check in `helper.test.mjs`; the end-to-end run grows only for something a
stand-in Chrome can't show.
- `../scripts/live-check.mjs`: the live check below.

## Before a release: the live check (by hand, read only)

The tests above can't see today's safeway.com. Before releasing a helper change, on the Safeway computer, with Chrome
signed in to Safeway and nobody using Simmer for a minute:

1. In this repo: `node scripts/live-check.mjs | pbcopy` (add words to search for instead of milk, if wanted).
2. In Chrome, open Simmer's side panel, right-click inside it, **Inspect**, then the **Console** tab. The first time,
   Chrome asks you to type `allow pasting` before it takes pasted code.
3. Paste and press Return. It opens one Safeway tab behind, loads the search and then the cart page, reads each with
   the helper's own reading, prints what it read, says "Live check: the helper reads Safeway right." or lists the
   problems, and closes the tab. Compare the two tables with what Safeway shows.

It presses nothing (no Add, +, −, Checkout, nothing on the sign-in page), types nothing, queues no job in Simmer and
sends nothing anywhere. If it says the page reads signed out, sign in to Safeway yourself and run it again.

## What's been seen on the real safeway.com, and what hasn't

Seen and working: searching, the cart page, pressing Add / + / −, checkout and its pickup times, test runs (Nov 14), and a
first real order (Nov 18). Not confirmed: what an order looks like on the Purchases page's Online tab (`PAGE.orders.entry`
is a guess, and the cart job's result keeps the page's words to fix it from), and whether the whole name of a shortened
title is always in the product's button labels. When something doesn't match, a `sample` or `snapshot` job's text (kept
with Simmer's "Safeway jobs" rows) shows what Safeway sent, to fix `PAGE` in Simmer.
