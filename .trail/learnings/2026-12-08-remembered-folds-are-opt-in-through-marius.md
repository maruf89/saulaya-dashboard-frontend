---
title: "Remembered folds are opt-in through the section helper, not every details element"
author: Marius
date: 2026-12-08
branch: features
cost: { minutes: 59, tokens: 746828 }
id: l-447fdf04
scope: repo
status: active
src: agent
touches:
  - README.md
  - app.js
  - deploy/app.saulaya.com.conf.example
  - deploy/dev-nginx.conf
  - offline-core.js
  - offline-core.test.js
  - outbox.js
  - outbox.test.js
  - recipe.js
  - recipe.test.js
---

## Decided
- Page sections fold and keep their open or closed state per page and title on the device, through section() only. They start open; folds that were closed before keep that default.
- The phone menu is the desktop sidebar as a drawer behind a menu button, the same on every device.
## Tried and ruled out
- Restoring every details element after each page draws: notes folds and per-batch plan folds open from their content, and a saved state would fight that; sections drawn later (Report after Run) would also be missed.
- The old swipe row of menu links: it relied on ::details-content, which Safari lacks, so every link stacked into a tall list.
In the code: app.js section() and foldsSaved() (localStorage key 'folds'), shell() and navKeys(); style.css drawer rules at the end.
