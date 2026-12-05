# Simmer, for Gemini

Simmer is one family's meal planner and shared grocery list, with phone ordering from Safeway through a Chrome helper.
The files below are the project's own instructions; they apply to you exactly as they do to Claude. Start with
docs/WORKING.md: how changes land on Dev, get checked and reach Prod, what never to touch, and the product decisions to keep.

Hard rules, in short (details in the files below):
- Branch from a fresh `origin/dev`; open pull requests into `dev`. Never push to or open pull requests into `main`; Prod
  only moves by `node scripts/ship.mjs --promote`, when Sam says.
- Never place an order. Anything touching checkout, passkeys or the checkout fingerprint follows docs/CHECKOUT.md, in its
  own pull request.
- Edit the helper only in `extension-src/`; run `npm run helper-check` for every helper change.
- No secrets printed or committed, no passcode typed or read, no AI model names in commits, stand-in names only.
- No product changes hidden in fix commits.

@./CLAUDE.md
@./docs/WORKING.md
@./docs/ARCHITECTURE.md
@./docs/DESIGN.md
@./docs/CHECKOUT.md

Older planning notes, for history only: docs/PLAN.md, docs/REVISION-NOV16.md. The browser checklist is docs/ui-test-plan.md.
