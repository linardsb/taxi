# PR #337 review, round 1: fix(db): run db test files one at a time to stop a TRUNCATE deadlock

**Head** 940012a · **Base** main @ `4d9b3998b31e4773d7f1c73faf6a3510d050fc22` (live `origin/main` tip at review time: `4d9b399`, same)
**Verdict: Approve**, with two Lows. Critical 0 · High 0 · Medium 0 · Low 2.

## Summary

One file, `db/vitest.config.ts` +5: `fileParallelism: false` so the four `@taxi/db` test files, which share the one `taxi_test` database, no longer run at the same time. That removes the cross-file lock interleaving behind the intermittent `40P01` (deadlock) in `protected-tables.test.ts`. The fix matches the stated intent and is the smallest change that removes the whole class of cross-file collision. No implementation report or plan exists for this branch (F3 from the 2026-12-01 gate session), so there are no documented deviations to weigh.

## Issues

### L1 (Low) `db/vitest.config.ts:6`: `maxWorkers: 4` is now dead config

Installed vitest is 3.2.7. Its config resolution (`node_modules/vitest/dist/chunks/coverage.DfSpMS-b.js:3587-3592`) overrides it:

```js
if (!resolved.fileParallelism) {
    // ignore user config, parallelism cannot be implemented without limiting workers
    resolved.maxWorkers = 1;
```

A reader sees "4 workers" beside "one file at a time". Fix: delete `maxWorkers: 4` (it was #332's cap; this package no longer needs it).

### L2 (Low) PR body: the Claim check block is stale against the body it sits in

The block (head `940012a`, 14:37:17Z) quotes sentences the body no longer contains: L22 "After the fix, at `940012a`: 3 consecutive manual runs green…" (body now says "at `4d9b399` plus the uncommitted diff later committed as `940012a`") and L23 "the `@taxi/db:test` Duration line inside the gate was 9.00s…" (body now gives 2.82–2.94s vs 3.30–3.45s from isolated runs). The body was edited after the check ran, so the block certifies a different text. Fix: re-run `claim-check.mjs` on the current body and replace the block, or drop it.

## Considered and rejected

- **The comment's named pair cannot deadlock** (code-reviewer agent, raised as Low). The agent reasoned from the schema that `TRUNCATE vehicles CASCADE` never locks a table the rides insert's FK check needs, and suggested the real pair was `TRUNCATE drivers CASCADE`. Rejected on primary evidence: the Postgres log names exactly the pair the comment names, three times (`docker logs taxi-db-1`, 14:25:16Z, 14:31:40Z, 14:31:51Z), e.g.

  ```
  Process 1169 waits for AccessExclusiveLock on relation 106351 of database 105047; blocked by process 1173.
  Process 1173 waits for RowShareLock on relation 106293 of database 105047; blocked by process 1169.
  Process 1169: TRUNCATE vehicles CASCADE
  Process 1173: insert into "rides" (...)
  ```

  Which relation the insert waits on (106293) was not resolved: the OIDs belong to a `taxi_test` database that global-setup has since dropped. The comment is accurate as written. The agent's other point stands and agrees with the PR body: `schema-constraints.test.ts:194` (the `ride_tariffs` insert) is not a party to the cycle; the body only uses its later duplicate-key error, logged by the same process, to place the other side in that file.

## Numbers pass

| Figure | Provenance | Check |
|---|---|---|
| db suite has 4 test files | observed | `ls db/tests/*.test.ts \| wc -l` → `4` |
| api uses its own DB | observed | `services/api/test/test-db.ts:10` `TEST_DB_NAME = 'taxi_api_test'` |
| 2 of 3 runs red before the fix | observed by author | Postgres log holds two deadlocks at 14:31:40Z and 14:31:51Z plus one at 14:25:16Z the body attributes to another session; consistent |
| 0.63s worst-case cost | derived, condition stated (db suite run alone) | 3.45 − 2.82 = 0.63, correct |
| `Tasks: 23 successful`, per-package counts | observed | matched by this review's gate run below |

### Claim-check comparison

Flags confirmed 0 · flags rejected 0 · figure findings it missed 1 (L2, its own staleness; it cannot detect that by design).

## Validation

`observed`, this review, worktree `../taxi-gate-f3` at `940012a`, Node 20 via `fnm exec --using=20`:
`COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4`, exit 0.

| Package | Result |
|---|---|
| all | `Tasks: 23 successful, 23 total`, `Cached: 0 cached`, `Time: 53.468s` |
| @taxi/db | `Test Files 4 passed (4)`, `Tests 48 passed (48)` |
| @taxi/api | `Test Suites: 96 passed`, `Tests: 1029 passed` |
| @taxi/shared | `Tests 336 passed (336)` |
| @taxi/dispatch | `Tests 367 passed (367)` |
| @taxi/driver | `Tests: 364 passed` |
| @taxi/rider | `Tests: 231 passed` |

Postgres logged 0 `deadlock detected` lines during this run (`docker logs --since <run start> taxi-db-1 | grep -c` → `0`). That makes 5 consecutive green gates after the fix (`derived`: the author's 4 plus this one), against 1 of 3 before.

CI on the PR (`gh pr checks 337`, observed): `check` pass 3m0s, `audit-diff` pass, `codeql` pass, `CodeQL` pass, `ready` pass.

## What is done well

- One setting removes every cross-file pair in the shared DB, whichever one fires next; no retry code, no test rewrites.
- The cause is taken from the Postgres server log, not inferred from the red assertion, and the comment records where its evidence came from.
- Order independence holds: the code-reviewer checked that the four files use disjoint phone numbers and order IDs, and every destructive statement in `protected-tables` runs inside a `ROLLBACK`, so the now-sequential files do not depend on which runs first.

## Recommendation

Approve. L1 and L2 are optional polish; neither blocks merge.
