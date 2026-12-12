---
title: "Library texts cite sources by number, and content files must not assume another content file ran first"
author: Marius
date: 2026-12-11
branch: features
cost: { minutes: 40, tokens: 175021 }
id: l-21656c83
scope: repo
status: active
src: agent
touches:
  - library.js
  - library.test.js
---

## Decided
- A library text cites its sources as [1], [2]..., numbered by a position stored with each link, not by source id, so the same text reads the same in any database. The content file refuses to load if a number in a text has no source or a source is never cited.
- Every citation is checked against Crossref before it goes in, and numbers in the texts are taken from the papers' abstracts, never from memory: on the first pass, about one in five citations written from memory was wrong.

## Tried and ruled out
- Reading a source shared with the profile file straight from the database: it broke whenever the notes file loaded first (verify loads content files alphabetically). Each content file lists every source it cites itself, using identical citation text so the shared upsert does not flip-flop.

## Watch out
- Checks on one content file must count only its own rows: the profile check once asserted a total source count and broke as soon as the library file added sources.
- In the dashboard, Element.replaceChildren does not flatten arrays: an array of paragraphs renders as "[object HTMLParagraphElement]". Spread or flatten first. Only a screenshot caught it.

In the code: db/content/ingredient_notes.sql, db/tests/content/{before,between,after}/, ../dashboard/library.js (angleView), scripts/check_sources.py.
