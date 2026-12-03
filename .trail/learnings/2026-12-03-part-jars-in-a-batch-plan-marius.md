---
title: "Part jars in a batch plan use ingredients only, stock and packaging stay whole"
author: Marius
date: 2026-12-03
branch: main
cost: { minutes: 3, tokens: 165072 }
id: l-bc0ac29e
scope: repo
status: active
src: agent
touches:
  - README.md
  - app.js
  - deploy/dev-nginx.conf
  - deploy/sales.saulaya.com.conf.example
  - sell.js
  - style.css
  - recipe.js
  - plans.js
---

## Decided
- Planned units may be decimal (10.2 jars) because some honey goes into tester jars. Ingredients follow the decimal; containers, lids, labels and stock added follow the whole number only.
- Lock ratios scales every ingredient line by the same factor and leaves units and packaging alone.
## Tried and ruled out
- Making stock counts decimal: sales, stock and labels all count whole jars.
- Letting direct "Make a batch" take decimals: only planning needed it.
## Watch out
- Anything that reads planned units as a whole number must floor, not round (the database function and the label plugin do).
In the code: recipe.js (planItem, planScale, planRatio), plans.js, backend db/migrations/0001_decimal_plan_units.sql.
