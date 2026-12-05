---
title: "Lock ratios resizes the whole batch, units included; part jars use ingredients only"
author: Marius
date: 2026-12-03
branch: main
cost: { minutes: 15, tokens: 215600 }
id: l-7a47ca8e
scope: repo
status: active
replaces: l-bc0ac29e
src: agent
touches:
  - README.md
  - plans.js
  - recipe.js
  - recipe.test.js
  - style.css
  - app.js
  - sell.js
---

## Decided
- Planned units may be decimal (10.2 jars) because some honey goes into tester jars. Ingredients follow the decimal; containers, lids, labels and stock added follow the whole number only.
- Lock ratios treats a change to one ingredient as a change of batch size: the other ingredients, the units (2 decimals) and labour scale with it. The user asked for the units to move too; a first version that kept them was wrong.
- A pending order is a sale row flagged pending: it holds stock at once, and counts in revenue and units sold only once marked done, dated the day it is marked done. The user chose this.
- A purchase is pending until Received is ticked. Its cost and the ingredient's price count at once; only the stock waits. The user chose this.
- Notes fields are collapsed behind their title unless they already hold text.
- Lock ratios is ticked by default, so a stray edit cannot skew a recipe (user's call).
- Mark as made asks for the batch ref in an in-page window: a browser prompt can be silently suppressed and the button then looks dead.
- A plan can be completed only when every batch is made; completed plans are locked until reopened, but made-batch info stays correctable.
- Make a batch is its own menu page again (the user missed it after it was folded into Stock).
- The batch-ref pattern belongs to the app (Settings page), not to the label plugin: Mark as made and the labels read the same one.
Quick sell sells the cart together with the picked item, using the cart's discount, date, channel, notes and pending tick, because the phone mock-up works that way. With an empty cart it sells one item: paid, today, no discount. Editing a saved sale keeps Quick sell as a separate one-item sale. The app keeps its own colours and font.
- The website builder gets a JSON export from the API instead of reading Postgres: prices, costs and sales cannot leak from the public side.
- Intentions are the honey products themselves; oils, tinctures and coffees have nothing to do with them (the user said so).
- No prices shown. English default, French required, Lithuanian optional. Two fonts at most. The old saulaya.com header need not be kept.
- French or Lithuanian text without a title is refused on save, because it used to be dropped silently.

## Tried and ruled out
- Keeping units fixed while ingredients scale under Lock ratios.
- Making stock counts decimal: sales, stock and labels all count whole jars.
- Letting direct "Make a batch" take decimals: only planning needed it.
- Counting a pending order only when done, stock included: the user wants jars reserved.
- Pending purchases leaving prices and spend totals alone.
- Keeping stock movements for unreceived purchases and filtering them out: many places sum movements.
- Folding Make a batch into the Stock page.
- Greying out Mark as made while there are unsaved changes: nothing visibly happened.
In the code: plans.js (askMade, batchInfo, setCompleted), backend plans.js and db/migrations/0003_completed_plans.sql, stockPage(true) in sell.js.
- Keeping it in the label plugin's settings.
- The numbers-only settings table, or a new table (25-collection limit): it is a row under the name app in plugins.settings.
In the code: backend batch-ref.js, db/migrations/0004_batch_ref_pattern.sql, settingsPage in app.js.
Preselecting a product as the mock-up does: unpicking after a quick sell is what stops a second tap selling it twice.
Day totals for the whole shop on the Sell page: clerks cannot read the report, so the totals cover the logged-in user's own sales.
- A read-only database role with web views (first plan): more to keep in step than an export.
- A Markdown box: people writing do not know Markdown.

## Watch out
- Anything that reads planned units as a whole number must floor, not round (the database function and the label plugin do).
- A change that would bring a batch under 1 unit is refused.
In the code: recipe.js (planItem, planScale, planRatio), plans.js, backend db/migrations/0001_decimal_plan_units.sql.
- Anything new that adds up sales must leave out pending ones; anything that counts stock must not.
- Purchases now default to not received, so scripts and test data must set it when they expect stock.
In the code: backend db/migrations/0002_pending_purchases_and_orders.sql, /sell/done-order and the report in the API index.js, app.js (noteFold, overviewPage), sell.js.
Anything inside the web folder gets published by a plain copy, design mock-ups included.
In the code: dashboard/sell.js makeSell (withCart, dayTotals); mock-up at dashboard/assets/salesview.dc.html.
- Social posting and the live domain switch are not built; both wait on the user.
- The dashboard has no build step: `editor.bundle.js` is prebuilt from the website folder's editor with `npm run build`.
- Health-style claims in product texts may not be allowed under EU rules.
- Browser checks that decode pictures hang under headless Chrome virtual time: drive them over the remote debugging port.

In the code: `website.js` (`webPage`, `picturePanel`), `app.js`.
