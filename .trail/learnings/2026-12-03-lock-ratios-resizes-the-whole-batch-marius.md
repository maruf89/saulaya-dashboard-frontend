---
title: "Lock ratios resizes the whole batch, units included; part jars use ingredients only"
author: Marius
date: 2026-12-03
branch: main
cost: { minutes: 2, tokens: 23774 }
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
---

## Decided
- Planned units may be decimal (10.2 jars) because some honey goes into tester jars. Ingredients follow the decimal; containers, lids, labels and stock added follow the whole number only.
- Lock ratios treats a change to one ingredient as a change of batch size: the other ingredients, the units (2 decimals) and labour scale with it. The user asked for the units to move too; a first version that kept them was wrong.
## Tried and ruled out
- Keeping units fixed while ingredients scale under Lock ratios.
- Making stock counts decimal: sales, stock and labels all count whole jars.
- Letting direct "Make a batch" take decimals: only planning needed it.
## Watch out
- Anything that reads planned units as a whole number must floor, not round (the database function and the label plugin do).
- A change that would bring a batch under 1 unit is refused.
In the code: recipe.js (planItem, planScale, planRatio), plans.js, backend db/migrations/0001_decimal_plan_units.sql.
