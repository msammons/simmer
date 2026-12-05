# Working on Simmer

How changes are made, checked and shipped, and the decisions behind the product, for any agent (Claude, Gemini or
another) working here. Read this with `docs/ARCHITECTURE.md` (how it's built, "Running it"), `docs/DESIGN.md` (what good
looks like) and `docs/CHECKOUT.md` (ordering rules, highest sensitivity). This repo is public: people are named by
stand-ins only. Sam is the owner and decides; Robin does the planning and shopping; Theo and Leo are the kids. Never
write anyone's real name, email or address in code, data, tests, commits or PR text.

## Who it's for, and where it stands

- One family, for good. No sign-up, no other households, no multi-user features.
- Stage (Dec 4, 2026): beta. The family uses Prod for real; Robin's feedback comes in rounds; Sam picks what gets built;
  each round is built on Dev, checked, then promoted to Prod.
- The Safeway helper (Chrome extension) stays: Safeway has no ordering service outside apps can use. Instacart was
  considered and rejected (Sam, Dec 4: "I like our feature set").

## Dev and Prod

| | Dev | Prod |
|---|---|---|
| Branch | `dev` | `main` |
| Address | https://simmer-dev-morales.vercel.app (also simmer-git-dev-morales-studio.vercel.app) | https://simmer-morales.vercel.app |
| Data | Redis keys under `simmer-test:` | Redis keys under `simmer:` (the household's) |
| Helper copy | `extension-dev/`, "Simmer Dev", Dev Chrome profile | `extension/`, "Simmer", Prod Chrome profile |

- Every change lands on Dev first. Prod only moves by promotion (below), when Sam says.
- Never write to Prod's data directly. `scripts/copy-prod-to-dev.mjs` gives Dev a copy of the household's data at the
  start of a feedback round (read-only Prod token; Dev keeps its own ordering, card, Face ID, sign-in and helper state).
- `simmer-test.vercel.app` is only a stand-in address inside the helper test; it answers "not found".
- Two Chrome profiles hold the two helpers and two Safeway accounts. Before any browser step, know which profile you're
  in; the Prod profile is the household's real cart and orders. If unsure, only read.

## How a change lands

1. `git fetch` first, then branch from `origin/dev` (a stale base once silently reverted a change, Nov 14).
2. Make the change. Keep a fix commit to the fix: no product changes or removed features hidden inside it (an earlier
   agent hid the tab bar on recipe pages inside a bug-fix batch; that's not allowed).
3. Before pushing: `npx next typegen && npx tsc --noEmit -p .`, `npx eslint`, `npx vitest run --dir src`. A data-logic
   fix gets a focused test that fails without the fix.
4. Push the branch and open a pull request into `dev` (never into `main`, and never push to `main`). `gh pr merge <n> --auto --merge` makes it merge itself when the "check" run passes (`dev` requires it). If
   it sits green and unmerged, merge it with `gh pr merge <n> --merge`.
5. After it merges, open Dev at phone size (375×812), look at what changed with real data, and fix anything plainly
   wrong before calling it ready.
6. Promotion to Prod, only when Sam says: from the main checkout on `main`,
   `node scripts/ship.mjs --promote --dry-run` (sets `SIMMER_DATA_PREFIX=simmer-test` itself), then without `--dry-run`. It refuses
   unless Dev's test run passed on Dev's checkout fingerprint, merges dev into main with a merge commit, keeps dev level,
   waits for Vercel, and releases the helper if its version changed.

Batching is fine and fast: low-risk fixes of one kind (UI state, parsing, caching, input checks) can share one PR.
Anything that touches checkout, passkeys or the checkout fingerprint gets its own PR (next section).

## Ordering, checkout and the helper

- Real money, no undo. Read `docs/CHECKOUT.md` before touching anything in checkout, placing, passkeys/Face ID, the
  limit, or the helper's checkout steps. Never weaken a rule there without Sam's explicit yes.
- Never place a real order, and never press Place order on Safeway, in any profile.
- A change to checkout code changes the checkout fingerprint (`src/lib/checkout-print.json`, `src/lib/checkout-print.test.ts`):
  say so in the PR; Dev needs a test run (Sam does it on his phone) before promotion, and Prod needs one before the
  next real order. These changes get the independent adversarial review CHECKOUT.md asks for.
- The helper is edited only in `extension-src/`. Never edit `extension/` or `extension-dev/`; they're filled by
  `node scripts/release-helper.mjs [dev]`. Every helper change: `npm run helper-check` (about 70 s, one clean run; a
  flaky case is a bug to find, not to rerun). Say in the PR whether a release and a test run are needed.
- New kinds of presses on Safeway's or Google's pages need Sam's yes first. Sam never wants to do Safeway chores by hand:
  where the helper can fix a Safeway state safely, it should. Sign-in stays his.

## Secrets and passcodes

- Secrets live only in Vercel and on Sam's Mac. Never print, log or commit them. Scripts that need keys read a pulled env
  file and delete it as they read it (`scripts/ops-env.mjs`).
- Never type, read or work around the household passcode. The passcode screen stays.
- Commits and PRs never name an AI model. Commit messages are plain words.

## Reading the live state

Each script takes a freshly pulled env file (`vercel env pull <file> --environment=production`, or
`--environment=preview --git-branch=dev` with `SIMMER_DATA_PREFIX=simmer-test` in front for Dev) and deletes it after.

- `scripts/feedback.mjs <file> [n]`: Robin's feedback (she holds Settings for half a second to leave it).
- `scripts/errors.mjs <file> [n]`: unexpected server errors, plus any answer that took a second or more ("Slow: N ms";
  the helper's jobs, checkout and reading a recipe from a link wait on purpose and are left out).
- `scripts/helper-status.mjs <file> [n]`: the helper's recent jobs, each with timed steps.
- `scripts/restore.mjs <file> <time> [--apply]`: put tabs back from a backup.

## Product decisions to keep

These are settled; don't undo them without Sam asking. More detail and reasons in ARCHITECTURE.md and DESIGN.md.

- **Planning:** one Meals page, days from today. Robin picks every dinner; Simmer never picks meals. Adding a dinner puts
  its things on the List; taking it off removes what only it needed. New plan starts over and asks first. No weeks or
  time periods on screen. Lunches aren't planned.
- **Nothing is ticked off for food.** No "made it", no lunch packing, no tracking the family won't do.
- **The List** is for checking what's at home: Have or Need on every thing, its four sections. Every dinner thing waits
  there until marked Need. Don't change its grouping when changing Shop.
- **Shop** is for buying: by store, each store's things under that store's areas in walking order (Safeway: Produce,
  Bakery, Deli, Meat & seafood, Dairy & eggs, Pantry, Snacks & drinks, Frozen, Household, Other; Trader Joe's and Costco
  have their own lists in `src/lib/areas.ts`). Areas are guessed once per name, remembered, and moved by her from a row's
  ⋯. Things put in the cart on Safeway's own site get their area guessed too (Dec 4). Rows are layout "E" at 17 pt: the
  full name on up to two lines, size and price on the small line, a small photo on matched Safeway rows.
- **Write-in meals:** typing in Find a recipe offers Add “…” for a meal with no recipe ("Pizza out"); it isn't saved to
  Recipes and adds nothing to the List.
- **No made-up ingredients:** a recipe saved by name only has no ingredient list until someone adds one; never generate one.
- **Words on screen:** plain words; no technical words (no "Gemini", "Sheet", "tab", "API"); no device names; no third
  person ("Not sure…", never "Simmer isn't sure…").
- **Behaviour:** no timers, polling, intervals or background jobs (load on open, on return, after a change, or on a
  push); every tap shows its result at once and saves behind it; risky actions ask first (a confirm, never Undo); no
  bars that push the page around (problems are an alert, no "Saving…"); plain controls over clever automatic ones;
  outside pictures are kept so they show offline.
- **Phones:** the family uses Chrome on iPhone, which is WebKit: iOS Safari quirks apply (a text field under 16 px zooms
  the page). No iPad layout; the wide layout is for the helper's view.
