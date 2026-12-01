# PR #337 review, round 2: fix(db): run db test files one at a time to stop a TRUNCATE deadlock

**Head** b4ab0d0 · **Base** main @ `4d9b3998b31e4773d7f1c73faf6a3510d050fc22` (live `origin/main` tip at review time: `4d9b399`, same)
**Verdict: Approve**, with two Lows. Critical 0 · High 0 · Medium 0 · Low 2.

## Summary

The PR changes one file, `db/vitest.config.ts` (+5 −1 against base). It adds `fileParallelism: false` with a comment giving the cause, and it removes `maxWorkers: 4`, which `fileParallelism: false` makes dead. Since round 1 there is one new commit, `b4ab0d0`, which removes `maxWorkers`, and the PR body was rewritten. The deep pass came from a fresh `code-reviewer` agent that was not shown round 1's report or the fixes report. No plan or implementation report exists for this branch.

## Issues

### R2-L1 (Low) PR body line 17: `schema-constraints.test.ts:194` points at the assertion, not the statement

The body says the duplicate-key error "is `schema-constraints.test.ts:194`". Line 194 is `/ride_tariffs_city_category_uix/,` inside `expect(...).toMatch(`. The insert that raises the error is `:180-191` (`db.insert(rideTariffs).values({ cityId: RIGA_CITY_ID, category: 'standard', … })`). This was already in the body at round 1, and the argument it supports does not change.
Fix: cite `schema-constraints.test.ts:180-191`.

### R2-L2 (Low) PR body line 88 overstates how the claim-check block was produced, and the unresolved citation has no note

Line 88 says L2 was fixed "by regenerating the claim-check block below against this body". The block was generated against the draft body without the block, which is the procedure `piv-create-pr` prescribes (`claim-check.mjs <draft-body.md> --details-out …`). That is why its line numbers (`L51`, `L53`) sit 35 lines below where those sentences now are (86, 88). The offset is expected. The sentence is what is imprecise.

The block also lists `node_modules/vitest/dist/chunks/coverage.DfSpMS-b.js:3587-3592` as "no such file at HEAD". The script resolves citations through `git ls-files`, and `node_modules` is untracked. The cited lines exist and say what the body claims (both reviewers read them), but the body does not say so.

Fix: change line 88 to "…against the body as drafted, before the block was inserted", and add one line under the block: "Unresolved citation is an untracked `node_modules` path; checked by hand."

Considered and narrowed: the agent also counted the line offset itself as a defect. Rejected, because the offset is a property of the prescribed procedure and does not misstate anything once line 88 is worded accurately.

## Fix-mechanism pass (round ≥ 2)

Round 1 raised no Critical or High, so there was no fix mechanism to probe for new failure modes. `.claude/reports/pr-337-review-fixes.md` exists and has a grep list and a dated closing command for each finding. Both were re-checked:

- L1: `grep -n maxWorkers db/vitest.config.ts` at `b4ab0d0` gives 0 hits. The agent independently confirmed the override at `coverage.DfSpMS-b.js:3587-3592` and the pool-level enforcement (`:2628-2631` forks, `:2764` threads, `:3097`, `:3217` vm pools). The removal is behaviour-neutral.
- L2: the live body no longer contains "9.00s" or "After the fix, at `940012a`:", and the block's totals line reads `head b4ab0d0`. The two new Lows above are separate from the stale-text defect round 1 raised.

## Guarantees pass

Skipped: the live `origin/main` is `4d9b399`, the same as round 1's recorded base. `mergeStateStatus` is `CLEAN`.

## Numbers pass

| Figure | Provenance | Check |
|---|---|---|
| db suite has 4 test files | observed | agent: 4 files in `db/tests/`, 3 of them use the DB (`postgis-helpers.test.ts` does not) |
| vitest 3.2.7 | observed | `pnpm-lock.yaml:8128`, `node_modules/vitest/package.json:4` |
| api uses its own DB | observed | `services/api/test/test-db.ts:10` `taxi_api_test` |
| before the fix: 1 green, 2 red of 3 | observed by author | rests on the Postgres log, which no longer holds the OIDs. Not re-checkable; consistent with round 1 |
| 0.63s worst case | derived, condition stated (db suite alone) | 3.45 − 2.82 = 0.63, max serial minus min parallel. Correct, and the label is correct |
| `940012a` 4th run `Time: 55.936s` | observed by author | matches the `940012a` gate output the previous body quoted |
| gate at `b4ab0d0`: `23 successful`, `56.267s`, per-package counts, 0 deadlocks | observed | consistent with this review's own gate below (same counts; time 57.13s here) |

### Claim-check comparison

Flags confirmed 0 · flags rejected 0 (it flagged 0; no Jev key, so nothing was judged). Its extreme-case list held 1 line (0.63s), which was re-derived above as correct. Figure findings it missed: 1, R2-L1. It sent the `:194` sentence as `citation_0` but could not judge it without a key.

## Validation

`observed`, this review, worktree `../taxi-gate-f3` at `b4ab0d0`, started 2026-12-01T15:01:04Z, Node 20 via `fnm exec --using=20`, with no other turbo, vitest or jest process running:
`COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4`, exit 0.

| Package | Result |
|---|---|
| all | `Tasks: 23 successful, 23 total`, `Cached: 0 cached, 23 total`, `Time: 57.13s` |
| @taxi/db | `Test Files 4 passed (4)`, `Tests 48 passed (48)` |
| @taxi/api | `Test Suites: 96 passed, 96 total`, `Tests: 1029 passed, 1029 total` |
| @taxi/shared | `Tests 336 passed (336)` |
| @taxi/dispatch | `Tests 367 passed (367)` |
| @taxi/driver | `Tests: 364 passed, 364 total` |
| @taxi/rider | `Tests: 231 passed, 231 total` |

`docker logs --since 2026-12-01T15:01:04Z taxi-db-1 | grep -c "deadlock detected"` → `0`.

CI on `b4ab0d0` (`gh pr checks 337`, observed): `CodeQL pass 5s`, `audit-diff pass 9s`, `check pass 4m15s`, `codeql pass 1m38s`, `ready pass 11s`.

## What is done well

- `b4ab0d0` is a one-line removal backed by the exact vitest lines that make it dead, and the agent found a second enforcement point at the pool level.
- Order independence holds now that the files run in sequence. `global-setup.ts:16-17` recreates `taxi_test` on every run. The files use disjoint phones and order IDs. Every destructive statement in `protected-tables` ends in ROLLBACK (`:146`, `:117-120`).
- The agent matched the comment's named pair to code: the lowercase drizzle `insert into "rides"` at `schema-constraints.test.ts:31-43` / `:124-134` against `TRUNCATE ${name} CASCADE` at `protected-tables.test.ts:280`. It also noted an unobserved sibling (`TRUNCATE drivers CASCADE`) that serialisation covers too.
- The body states the cross-session limit instead of claiming it is fixed.

## Recommendation

Approve. R2-L1 and R2-L2 are wording fixes in the PR body only, and neither blocks merge.
