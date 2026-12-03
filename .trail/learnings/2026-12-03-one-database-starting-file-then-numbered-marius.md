---
title: "One database starting file, then numbered migrations"
author: Marius
date: 2026-12-03
branch: plugin-host
cost: { minutes: 37, tokens: 1451723 }
id: l-72ba9838
scope: repo
status: active
src: agent
touches:
  - app.js
  - style.css
  - sell.js
---

## Decided
The current database is the starting point: one schema file creates everything, and the old step-by-step history, importer and local Directus runner are gone. Every later database change is a new numbered migration; the starting file is not edited. Asked for by the owner before the first real go-live, so there is no older install to upgrade.
The owner asked for two copies of the database that sync. It is a guarded whole copy in one direction at a time (pull or push) of app tables and uploaded files; logins, users and roles stay per side. The side written to is backed up first, and if it changed since the last sync the word "overwrite" is required.
The generic add/edit form for sales in `app.js` was removed, because it picked its own sale numbers (reusing deleted ones) and skipped the sales audit log. The Sales list opens a read-only sale (`salePage` in `sell.js`) with Edit in Sell and Delete. Anything new that changes a sale should use the `/saulaya/sell/*` endpoints rather than the item API, because only those keep numbering and the audit log right.

## Watch out
Two app tables point at Directus's file table, so the schema can only be applied after Directus has created its own tables (a setup script does that; the Postgres init folder cannot). There are 25 app tables, the free licence limit.

In the code: db/schema.sql, db/migrations/README.md, scripts/setup_db.sh.
The copy runs with triggers off and wraps itself in one transaction, so a cut-off stream commits nothing. macOS blocks background jobs from reading Documents, so the weekly backup job runs its own copy of the backup script from Application Support; reinstall it after changing the script.

In the code: scripts/sync.sh, scripts/schedule_backup.sh.

## Tried and ruled out
Two-way merge or replication: both sides hand out their own sale numbers and row ids, and triggers create stock movements, so two sets of changes cannot be combined safely.
