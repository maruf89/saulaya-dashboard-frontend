---
title: "A saved batch plan keeps its own amounts, and recalculating batches must leave plan-made batches alone"
author: Marius
date: 2026-11-30
branch: main
cost: { minutes: 13, tokens: 214735 }
id: l-76ef9b14
scope: repo
status: active
src: agent
touches:
  - plans.js
  - recipe.js
---

## Decided
Each plan is one self-contained document holding a copy of the amounts, waste and notes, with no prices or links, so the maker role can be given it as is. Marking a batch as made takes out the plan's amounts, not the current recipe's, once only. Those stock batches are flagged so "Recalculate from batches" skips them; without that it would overwrite the edited amounts. Maker's notes save separately and do not bump the plan version, so they never throw away an editor's edits.

In the code: planning.batch_plans, planning.make_planned_batch and stock_batches.from_plan (migration 0019), plans.js in the API extension and the dashboard, planItem/planScale/planTotals in recipe.js.

## Tried and ruled out
Separate tables for plans, batches and lines: History would work, but more screens and rules. Saving only SKUs and units and recalculating on open: saved plans would change when a recipe changes. An undo for "made" was left out.

## Watch out
Directus already shows 25 non-system collections here, the free licence figure, so the plan table sits in its own schema, which Directus does not see. Unsaved edits are dropped if the saved plan changed meanwhile (for example a maker marks a batch made).

In the code: db/tests/batch_plans_check.sql; bash scripts/test_roles.sh covers the maker role.
