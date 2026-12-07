---
title: "Make a batch lives on the Batches page with the plans, not as its own menu entry"
author: Marius
date: 2026-12-07
branch: offline-pwa
cost: { minutes: 23, tokens: 367042 }
id: l-8f83018b
scope: repo
status: active
src: agent
touches:
  - plans.js
  - sell.js
  - app.js
---

## Decided
- To make the menu shorter, the user asked (7 Dec 2026) to merge Make a batch with Plans. The one-off form stays, folded, on the Batches page. This replaces the 3 Dec choice of a separate Make a batch page.
- Makers may complete a plan; only editors reopen it (user's call).
## Tried and ruled out
- Dropping the one-off form in favour of a one-batch plan: three steps instead of one.
## Watch out
- On 3 Dec the user missed Make a batch after it was folded into Stock. If they miss it again, unfold the form before bringing back a menu entry.
- A page that rewrites its own address while loading can take over the address of the page clicked next: only write it while the address is still that page's.
In the code: plans.js (plansPage), sell.js (stockPage(true)), app.js (costsPage draw).
