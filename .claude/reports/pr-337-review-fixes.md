# PR #337 review fixes (round 1)

Review: `.claude/code-reviews/pr-337-review.md` (Approve, Low 2). Branch `fix/gate-green-f3`, worktree `../taxi-gate-f3`.
Triage (owner's direction): fix L1 and L2 now. Nothing deferred, nothing needs a manual look.

| Finding | Outcome | Where |
|---|---|---|
| L1 `maxWorkers: 4` is dead config | fixed | commit `b4ab0d0`, pushed |
| L2 stale claim-check block in the PR body | fixed | PR body edited with `gh pr edit 337 --body-file` (no commit; the body is not in the tree) |

## L1: `db/vitest.config.ts:6` `maxWorkers: 4`

What was wrong: vitest 3.2.7 forces `maxWorkers = 1` when `fileParallelism` is false, so the line described a setting that never took effect. `observed`, the override at `node_modules/vitest/dist/chunks/coverage.DfSpMS-b.js:3588-3591` in this worktree:

```js
	if (!resolved.fileParallelism) {
		// ignore user config, parallelism cannot be implemented without limiting workers
		resolved.maxWorkers = 1;
		resolved.minWorkers = 1;
```

Fix: the line is deleted. The comment is unchanged, as the brief required. There is no regression test: the change has no behaviour to test, because the resolved config was `maxWorkers = 1` before and after. Proof is the db suite in the gate below, `Tests 48 passed (48)`.

Copy sweep, `observed` 2026-12-01 ~14:58Z:

- `grep -rn "maxWorkers" db .claude/plans .claude/reports` (worktree, excluding node_modules): 0 hits in `db/` after the fix. There are 7 hits in plans and reports, and every one is about the api's Jest `maxWorkers: 1` (`rider-comms-sms-tracking-page.md:309`, `deploy-hetzner-environment.md:357`, `api-ride-vehicle-stamp.md:252`, `harden-maps-seam-spend-controls.md:501`, `api-gate-flake-193-report.md:62,216`, `api-dispatch-close-double-assignment-report.md:68`). None is a copy of this setting.
- PR body: `grep -n maxWorkers` hits L2 (Summary: "already had `maxWorkers: 4`…"). That describes the state before the fix and is still true, so it is kept. L6 is new and records the removal. Lines 55-57 are inside the claim-check block quoting L2 and L6.
- No plan or implementation report exists for this branch.

Closing command, run 2026-12-01T14:59:51Z against `b4ab0d0`:

```
$ grep -n maxWorkers db/vitest.config.ts
exit=1
```

## L2: stale "Claim check (log-only, #302)" block

What was wrong: the block (head `940012a`, 14:37:17Z) quoted sentences the body no longer contained.

Fix: the body was rewritten for head `b4ab0d0`. It records L1 under "What changed", replaces the gate output with this round's gate, and changes the old "4th green run… is below" sentence to name the `940012a` run inline, since the block below now belongs to `b4ab0d0`. `claim-check.mjs` was then re-run on that exact body without the block (`--details-out`), and its output was pasted unchanged. Result line: `units 19 · questions 35 · flagged 0 · extreme 1 · unresolved 1 · failed 0 · model none · head b4ab0d0 · 2026-12-01T14:59:34.886Z`.

- extreme 1: "The worst case is 3.45 − 2.82 = 0.63s more per gate." Re-derived by hand: 3.45 − 2.82 = 0.63. Correct.
- unresolved 1: `node_modules/vitest/dist/chunks/coverage.DfSpMS-b.js:3587-3592` is "no such file at HEAD" because `node_modules` is not tracked. The lines exist in the installed package (quoted under L1 above).

Sweep for the retired text, run on the live PR body:

- `grep -nE "9\.00s|After the fix, at .940012a.:|head 940012a"`: 0 hits (exit 1).
- `grep -n "head b4ab0d0"`: 1 hit, L79 (the block's totals line).
- Attribution: `grep -niE "co-authored|generated with|claude"` on the body file found one hit, L86, which is the "CLAUDE.md's 'one gate at a time' rule" sentence. It is not attribution.

Closing command, run 2026-12-01T14:59:51Z against the live body:

```
$ gh pr view 337 --json body -q .body | grep -nE "9\.00s|After the fix, at .940012a.:|head 940012a"
exit=1
$ gh pr view 337 --json body -q .body | grep -n "head b4ab0d0"
79:units 19 · questions 35 · flagged 0 · extreme 1 · unresolved 1 · failed 0 · model none · head b4ab0d0 · 2026-12-01T14:59:34.886Z
```

## Validation

`observed`, worktree `../taxi-gate-f3` at `b4ab0d0`, started 2026-12-01T14:58:19Z, with `pgrep -fl "turbo|vitest|jest"` empty beforehand:
`COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 fnm exec --using=20 pnpm turbo run typecheck lint test build --force --concurrency=4`, exit 0.

```
 Tasks:    23 successful, 23 total
Cached:    0 cached, 23 total
  Time:    56.267s
@taxi/db:test:  Test Files  4 passed (4)
@taxi/db:test:       Tests  48 passed (48)
@taxi/api:test: Tests:       1029 passed, 1029 total
@taxi/shared:test:       Tests  336 passed (336)
@taxi/dispatch:test:       Tests  367 passed (367)
@taxi/driver:test: Tests:       364 passed, 364 total
@taxi/rider:test: Tests:       231 passed, 231 total
```

`docker logs --since 2026-12-01T14:58:19Z taxi-db-1 | grep -c "deadlock detected"` → `0`.

## Pushed

`b4ab0d0 fix(db): drop dead maxWorkers from db vitest config (PR 337 L1)` was pushed to `origin/fix/gate-green-f3`. The commit has no attribution trailer. CI on `b4ab0d0` (`gh pr checks 337`, observed after the run finished): `CodeQL pass 5s`, `audit-diff pass 9s`, `check pass 4m15s`, `codeql pass 1m38s`, `ready pass 11s`. `mergeStateStatus` is `CLEAN`.
