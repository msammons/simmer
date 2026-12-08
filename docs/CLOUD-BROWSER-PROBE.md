# Cloud browser probe (Dec 7, 2026)

Could a hosted cloud browser replace the Chrome helper on Sam's Mac later? A feasibility probe only: nothing in Simmer,
the helper, checkout or Redis changed. Script: `scripts/probe-cloud-browser.mjs`.

**Verdict so far: works.** Safeway loaded signed in on every page from Browser Use Cloud's US residential proxy, with
CAPTCHA solving switched off and confirmed off: no Imperva page, no CAPTCHA, no 403 in five runs. Still open: whether the
sign-in lasts across days (runs so far were within 20 minutes of signing in), and what an Add costs.

**Cost is the catch.** The Dec 7 Drive doc's "under $1 a month" assumed one short order a week. At Prod's real volume a
cloud helper costs about **$55–90 a month** if one browser stays open through the day, and **about $390 a month** if each
job opens a fresh browser. Details below.

## How it was run

- Provider: Browser Use Cloud ("remote browsers"), pay as you go: $0.06 a browser-hour, $5 a GB through its residential
  proxy, $1 free credit. Chosen over Steel ($0.10 an hour, $10 a GB, $10 deposit for the proxy) for half the running
  cost. Steel's CAPTCHA solving is off by default; Browser Use's is on by default, so the script turns it off at creation
  and again over the browser connection, reads it back, and stops before any Safeway page if it isn't off. It also stops
  if a solver ever starts. Neither happened.
- Sam made the account and the key himself; the key lives only in `~/.simmer-probe/keys.env` on his Mac.
- Run 1: Sam signed in to Safeway himself (Google sign-in) in the provider's live view; the browser profile kept the
  sign-in (cookies) for later runs.
- Runs 2–5, read-only: Safeway's home page, the cart (`/erums/cart`), one search ("milk"), the checkout page
  (`/erums/checkout`), then the cart and the search again in the same browser. Pages were opened and read; nothing was
  pressed: no Add, no Continue, no pickup time, no Place Order.
- Signed in or not is read the helper's way (Safeway's Sign In showing in the page header, or being sent to the sign-in
  page). Blocked is a 403/429, an Imperva or CAPTCHA page by its words or page code.

## Runs

| # | When (PT) | Pages | Blocked | Signed in | Proxy MB | Cost |
|---|---|---|---|---|---|---|
| 1 | Dec 7 22:38 | sign-in, home | no | yes | 19.3 | $0.097 |
| 2 | Dec 7 22:49 | home, cart, search, checkout | no | yes, all | 21.4 | $0.106 |
| 3 | Dec 7 22:52 | + cart and search again | no | yes, all | 22.6 | $0.112 |
| 4 | Dec 7 22:53 | same, pictures and fonts blocked | no | yes, all | 36.7 | $0.181 |
| 5 | Dec 7 22:55 | same as 3 | no | cart, search, checkout yes; home's header showed Sign In | 22.7 | $0.112 |
| | | | | | **145** | **$0.61** |

- Run 4 tried to save bandwidth by not loading pictures; the way it blocked them (Playwright request interception) also
  turns off the browser's cache, so repeat pages downloaded everything again. Not a usable saving; dropped from the script.
- Run 5's home page showed Safeway's Sign In in its header while the cart, search and checkout pages right after it were
  signed in. The helper already distrusts a single signed-out reading on the home page (it shows Sign In while it
  builds); the cart and checkout pages are the ones that count.
- The checkout page showed Order info, Schedule pickup time with More times, Payment and Place Order: the same page the
  helper uses. Times weren't opened (that needs a press).
- Each run also met Safeway's cookie banner ("Necessary only" / "Continue with all"); the profile doesn't keep the choice
  between browsers. A cloud helper would need to answer it (Necessary only) each time a browser opens.

## MB and seconds per page

From the browser's own count of bytes received (it matched the provider's proxy figure within 5%). "Built" is when the
page's own content showed (products, the cart, the checkout sections).

| Page | Fresh browser | Same browser again | Built in |
|---|---|---|---|
| Home | 8.5 MB | – | 2–5 s |
| Cart | 5.4–5.8 MB | 0.70 MB | 2–3 s (1.8–1.9 s again) |
| Search | 3.85 MB | 0.65 MB | 3–3.5 s (2.5 s again) |
| Checkout | 2.2 MB | – | 3 s |
| Add | not measured (needs a press) | | |

A fresh browser pays for Safeway's scripts and pictures once, about 15–20 MB for the first couple of pages; after that a
page costs well under 1 MB. Browser Use's profile keeps cookies but not the browser's cache, so every new browser starts
cold.

## Projected monthly cost at Prod's volume

Prod's helper does about 175 cart reads, ~100 Adds and ~40 searches a day (`node scripts/helper-status.mjs`). An Add is
counted as one warm search page (0.65 MB), likely high.

| How the browser is kept | Proxy a day | Browser time | A month |
|---|---|---|---|
| A fresh browser for each job (~8 MB each, 315 jobs; 1-minute minimum each) | ~2.5 GB | ~5 h a day | **~$390** |
| One browser open through busy stretches, ~6 fresh starts a day (~15 MB each) | ~0.3 GB | ~6 h a day | **~$55** |
| One browser always open (reopened every 4 h, the provider's limit) | ~0.3 GB | 24 h a day | **~$90** |

Proxy traffic is most of the cost ($5 a GB). Fewer cart reads would cut it directly: the cart read is the most frequent
job. Steel at its pay-as-you-go prices would be about double.

## What a cloud helper would still need (not built)

- The job runner on the server side instead of in Chrome (`src/lib/jobs.ts` jobs run by a Vercel function or a small
  worker), and `extension-src/safeway.js`'s tab driving rewritten for Playwright; `page.js`'s page reading ports almost
  as is.
- Signing in again when Safeway signs out: today the helper signs Sam in through Google itself; in the cloud that would be
  the live view, with Sam doing it.
- The cookie banner answered each time a browser opens.
- A decision on keeping a browser open versus opening one per batch (the cost table above).

## Still to do

- A run the next day, and a few days later, to see the sign-in last (add the rows above).
- Spend so far: $0.61 of the $1 free credit; nothing bought.
