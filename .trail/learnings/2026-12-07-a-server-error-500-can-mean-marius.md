---
title: "A server error 500 can mean the database refused the change or that it is unreachable, so the offline queue asks before giving up"
author: Marius
date: 2026-12-07
branch: main
cost: { minutes: 58, tokens: 395783 }
id: l-468b825e
scope: repo
status: active
src: agent
touches:
  - outbox.js
---

## Decided
- On a 500 the offline queue calls an endpoint that reads the database. If that fails too it waits; if it answers, the change is marked Not saved with Retry and Discard. Directus answers 500 both for a trigger's refusal and for a stopped Postgres.
In the code: `later` and `databaseDown` in `outbox.js`, probing `/saulaya/me`.
## Tried and ruled out
- Retrying every 500: one refused delete (supplier in use) held the whole queue for ever.
- Retrying only 502, 503 and 504: a database outage then failed every queued change and abandoned the undo deletes.
