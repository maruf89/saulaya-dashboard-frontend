---
title: "Folklore is site-safe story, traditional medicinal use stays in the library for non-EU marketing; fetch PMC full texts through the NCBI API, not the web pages"
author: Marius
date: 2026-12-15
branch: main
cost: { minutes: 192, tokens: 1843292 }
id: l-403a6c5d
scope: repo
status: active
src: agent
touches:
  - library.js
  - library.test.js
---

## Decided
- Two new library angles: `folklore` (legends, names, rituals, told as stories, may go on the EU site) and `traditions` (how cultures used the plant, including old medicinal use). Traditions text is library-only: it is material for non-EU marketing, where claims rules differ (FTC/FDA, Health Canada, MHRA), and must not be copied onto the EU site.
- Product copy is loaded only where the live field still equals the frozen original text (`was`), so a person's edit on the live site is kept and listed in a NOTICE, never overwritten.

## Tried and ruled out
- Fetching PMC / NCBI article pages and Elsevier/Hindawi pages with a web fetcher: reCAPTCHA, redirect stubs or 403. Europe PMC REST returned 500 that day.
- What works: NCBI E-utilities `efetch.fcgi?db=pmc&id=<PMCID>` for open-access full text, with a generic User-Agent.

## Watch out
- Every quoted folklore line was checked verbatim against the cached source page; two near-misses were wording slips ("the noble warriors", a spaced comma). Re-check quotes if you edit stories.
- Shiitake, shatavari and acerola have thin folklore; the notes say so rather than inventing.

In the code: backend/db/migrations/0022_folklore_angles.sql, backend/db/content/ingredient_notes_folklore.sql, backend/db/content/product_copy.sql, dashboard/library.js ANGLES.
