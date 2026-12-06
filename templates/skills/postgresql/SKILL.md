---
name: postgresql
description: PostgreSQL rules for {{PROJECT_NAME}} (migrations without downtime, types and constraints, queries and indexes, transactions and locks, tests against a real instance). Read before a task that adds or changes a migration, a table, an index, a query or a transaction.
user-invocable: false
---

# PostgreSQL

A stack skill: not loaded with any agent. Read it before a task that touches a
migration, a table, an index, a query or a transaction. A rule in the
project's standards documents wins over this file.

## Migrations
- One forward migration per schema change, in the project's migration tool. A
  migration that already ran anywhere is never edited: the fix is a new one.
- The old code keeps running while the migration runs. Expand, migrate,
  contract: add the new column or table (nullable or with a default), write to
  both, backfill in batches, switch the reads, and only in a later change
  remove what is old. A rename or a drop in one step breaks the running
  version.
- Locks: `ALTER TABLE` takes a lock that blocks reads and writes. On a table
  with data:
  - create an index with `CREATE INDEX CONCURRENTLY` (outside a transaction:
    the migration tool has a switch for it);
  - add a foreign key or a check as `NOT VALID` and `VALIDATE CONSTRAINT` in a
    second step;
  - add `NOT NULL` only after the backfill, through a validated check;
  - set a `lock_timeout` in the migration, so it fails instead of queueing
    every other query behind it.
- A data migration is repeatable (it can stop and run again) and bounded
  (batches), never one statement over the whole table.

## Types and constraints
- `timestamptz` for an instant; `numeric` for money and exact quantities,
  never `float`; `text` unless the length is itself a rule; `uuid` or an
  identity column for keys; `jsonb`, not `json`.
- The rule lives in the database too: primary key, foreign key, `UNIQUE`,
  `CHECK`, `NOT NULL`. A check only in the application loses under
  concurrency. A unique violation is translated to the contract's conflict
  error, not to a 500.

## Queries and indexes
- Values are always bound parameters; SQL is never built by joining strings
  with input.
- Select the columns the use case needs; page every list (keyset on large
  tables, offset only on small ones) with a stable order.
- One query per collection, not one per row (N+1): assert the number of
  queries in a test when the change adds a list.
- A new query over a large table is checked with `EXPLAIN (ANALYZE, BUFFERS)`
  on realistic data, and the plan summary goes to `design.md`.
- An index answers a query that exists: foreign keys used in joins and
  deletes, frequent filters; in a composite index, equality columns first,
  the range column last. No index without a query that uses it.

## Transactions and locks
- Short, and with no network call inside (HTTP, message broker, e-mail).
- Under the default `READ COMMITTED`, read-then-write loses updates: use a
  version column (optimistic), an atomic `UPDATE … WHERE`, or `SELECT … FOR
  UPDATE`, taking locks in the same order everywhere to avoid deadlocks.
- A queue in a table: `FOR UPDATE SKIP LOCKED`.
- A serialization failure (`40001`) or a deadlock (`40P01`) is retried, and
  the retried work is idempotent.
- Connections come from the pool and go back before any slow call; the pool
  is sized against the server's connection limit.

## Tests
- integration: against a real PostgreSQL of the production major version, in
  a container; never another engine standing in for it. The migrations run
  from zero in the suite: that is their test.
- Each test owns its data (rollback or cleanup) and does not depend on order.
- No Docker on the machine: the level is `skipped` with that reason.

## Safety
- Only the local or the test database. Never connect to a shared, staging or
  production instance, and never read or print a connection string or a
  password from `.env`.
- `DROP`, `TRUNCATE` or a `DELETE` without `WHERE` only inside a migration
  the change's proposal names.

## Review checklist
- The migration is safe with the previous version of the code running, and
  takes no long lock on a table with data.
- Constraints carry the rules; types are the right ones.
- No string-built SQL, no N+1, no unbounded list, no query without an index
  on a large table.
- Transactions are short and the concurrent case has a test.
