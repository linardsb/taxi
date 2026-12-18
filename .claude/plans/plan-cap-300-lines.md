# 300-line plan cap in taxi and email-hub

**Epic**: none (owner brief, 2026-12-17) · **Base**: `origin/main` in each repo: taxi `3bb5431`, email-hub `d9e83d7c`
· **Builds on**: gilchrist `62a6e69`, `c46d6cb`, `34b8cb6` (read-only reference)

## Goal
Plans written in either repo are 300 lines or fewer. The planning skill's template has about 20 sections that repeat
the same facts (phases, tasks, checklists, amendments), so the number alone does not shorten a plan: the template is
replaced by gilchrist's (one task block per file, one tests table, expected size, coverage table, each fact once).
Every skill, command and rule that names the old headings moves to the new ones. The lessons each repo paid for stay,
as short instructions to the planner outside the template.

## Out of scope
- taxi's 500-line limit for source files (`CLAUDE.md`, Hard rules) and any product code
- old plans, reports, reviews and test fixtures, including `claim-check.test.mjs:25,152,155`
- `PORTED-FROM-TAXI.md:22` in email-hub: a record of the import, not an instruction
- gilchrist's paths, vault, `check.sh`, agent names, glossary step, and its rule about never opening new issues
- pushing, PRs, merging; the existing checkouts

## Expected size
About 1,700 lines across 25 files (`expected`): the two planning skills 1,610 (1,206 removed, about 400 added), the
other 23 files about 90. This plan and the implementation report are not counted. Nothing here is product code.

## Decisions
- D1: the repo lessons sit in one numbered section of the planning skill, so the template stays short and no lesson is
  copied into every plan.
- D2: taxi's template gets a `## UX` section, because taxi's `CLAUDE.md` requires a breadboard, states, 44px targets
  and a friction audit in every feature plan. Left out when the ticket has no UI.
- D3: cited lines are opened at "the base the work starts from", not always `origin/main`, so a stacked ticket is right.
- D4: seams are listed in the report for the owner, but only a seam that does not exist yet is a plan-changing question.
  Otherwise `piv-run-full-loop` would stop on every ticket.
- D5: code no task asked for is High and blocks; a change over twice the expected size is Medium (gilchrist `c46d6cb`).
- D6: `be-planning`, `fe-planning` and both parallel-plan commands keep their own headings and get the cap plus "no
  pasted code". The preflight commands read both formats.
- D7: lesson wording keeps the phrases taxi's `REMEDY-LEDGER.md` greps for, so closed rows still verify.
- D8: email-hub's Makefile citations use target names. The line numbers in the old skill are stale
  (`observed` 2026-12-17: `Makefile:182` is blank, `:209` is a ruff line).
- D9: the worktree branches are `chore/plan-cap-300`; the commits are `chore(skills): …` to match.

## Read first
- `/Users/linardsberzins/Developer/gilchrist/.claude/skills/piv-plan-implementation/SKILL.md`: the target structure

## Tasks

Paths are relative to `.claude/` in `/Users/linardsberzins/Desktop/cloned_repos/{taxi,email-hub}-plan-cap-300`. Each
check is a grep or command run from that worktree. Tasks 1 to 9 are taxi, 10 to 25 email-hub.

### 1. taxi `skills/piv-plan-implementation/SKILL.md` (rewrite, 571 removed, about 190 added)
- **Change**: sections 1 Resolve the input, 2 Research, 3 Size it then split or write, 4 Template, 5 Tests rules,
  6 Before handing over, 7 Repo lessons, Report.
  - Cap: 300 lines, wrapped at 120 characters, table rows up to 250. Over it: stop, write no plan, propose the split
    with a short entry per ticket, a table that places every requirement, and the findings the plans need. Never cut a
    requirement to fit. A rule of thumb for the plan's length lets the planner split before writing.
  - Section 6 also checks that no filter drops a case the ticket asks for, every input has a source, every Check can
    pass, and a changed measurement names its other callers (each one a fault the T1 rounds found).
  - Template sections in order: Goal, Out of scope, Expected size, Decisions, Read first, UX, Tasks, Tests, Acceptance,
    Coverage, Open questions. Task fields: Change, Copy, Watch, Check. Filename stays
    `.claude/plans/{kebab-case-descriptive-name}.md`.
  - Lessons: fact checks; lint-config check; turbo env list; database checklist; figures; enum `Record`; realtime
    connect order; worst-case ordering; manual steps; cheapest check; both halves of a mutation claim; Watch is
    binding.
  - Plans are edited in place after approval. No amendments log.
- **Watch**: `research-agent` and `codebase-analyst` do not exist here; use the built-in `Explore` agent. Do not mention
  a Progress block: `piv-implement` keeps none.
- **Check**: T1, T2, T3 (AC1, AC2, AC3)

### 2. taxi `skills/piv-implement/SKILL.md` (change, about 25 lines)
- **Change**: lines 41-46, 56, 63-70, 74 and 101-102 name Tasks, Tests, Acceptance, Coverage and UX. One line says a
  plan in the old format is followed by its own headings, and step 3 names the old test sections. Logging is added where
  the plan or `references/logging-standard.md` asks for it. Line 98-99: a documented deviation does not cover the two
  flags of task 3.
- **Check**: T4, T5 (AC4, AC5)

### 3. taxi `skills/piv-review-pr/SKILL.md` (change, about 20 lines)
- **Change**: lines 72-74 name Acceptance, Read first and a task's Watch, with the old names for old plans and no line
  numbers into the planning skill. Phase 2 deviations, Phase 3 "acceptance commands", Phase 4 scope pass with the two
  flags (both numbers given, generated files not counted, size flag skipped when the plan has no `## Expected size`, an
  old plan's AMENDMENTS count as asked for), Phase 5 verdicts per D5.
- **Check**: T4, T6 (AC4, AC6)

### 4. taxi `skills/piv-commit/SKILL.md` (change, about 6 lines)
- **Change**: lines 19-24: divergences are edited into the plan text in place, in its Tasks and Tests; an old-format
  plan under its own headings.
- **Watch**: never add a task for unrequested code or change Acceptance or Expected size here, or task 3's flags cannot
  fire.
- **Check**: T4 (AC4)

### 5. taxi `skills/piv-fix-review-findings/SKILL.md` (change, 2 lines)
- **Change**: section 2 step 2: if the PR has a plan, add the fix and its test line to the plan text first, tagged with
  the finding. Code nobody asked for is removed, never given a task.
- **Watch**: without this every review fix is flagged as unrequested code by task 3.
- **Check**: `grep -c "no task asked for" skills/piv-fix-review-findings/SKILL.md` -> 1 (AC6)

### 6. taxi `skills/piv-run-full-loop/SKILL.md` (change, 2 lines)
- **Change**: after line 29: if planning ends in a split proposal, or in an unanswered question that changes the plan
  (marked `(blocks)` in the template), stop and report it.
- **Check**: `grep -c "split proposal" skills/piv-run-full-loop/SKILL.md` -> 1 (AC7)

### 7. taxi `skills/piv-slice-epic/SKILL.md` (change, about 8 lines)
- **Change**: lines 39-41, 50-51 and 74: the limit is the plan. Split a ticket when its plan would pass 300 lines; 500
  to 1,500 changed lines is only reachable when the change is mechanical or sits in few files. Guide for the slicer:
  about 20 files with real edits, or about 30 when most are test files or one-line edits.
- **Watch**: the guide is `derived`: 300 lines less about 120 for the other sections, at 8 lines per real edit and 4 per
  small one. Two drafts from the T1 rounds gave those rates.
- **Check**: `grep -c "300 lines" skills/piv-slice-epic/SKILL.md` -> 2 or more (AC8)

### 8. taxi `system-reviews/REMEDY-LEDGER.md` (change, about 6 lines)
- **Change**: one dated amendment: the planning skill was rewritten, the closed rows' greps still hold, their line
  numbers do not, and L8's new locator is "Watch is binding".
- **Check**: T3 (AC3)

### 9. taxi `docs/build-playbook.md` at the repo root (change, 1 line)
- **Change**: line 56 names tasks, tests and acceptance commands, as the new template does.
- **Check**: T4 (AC4)

### 10. email-hub `skills/piv-plan-implementation/SKILL.md` (rewrite, 635 removed, about 210 added)
- **Change**: as task 1, with `.agents/plans/`, no UX section, and the "Deferred Items Touching This Plan" table always
  present in the template. Section 7 also holds Plan Inputs (vertical slice, email HTML, flags, settings, migrations,
  agents and judges, converter) and the deferred-items grep.
- **Watch**: `skills/converter-fix/SKILL.md:41` carries that table forward by its exact name.
- **Check**: T1, T2, T3 (AC1, AC2, AC3)

### 11. email-hub `skills/piv-implement/SKILL.md` (change, about 25 lines)
- **Change**: as task 2, at lines 44-49, 59, 66-73, 77 and 106-107.
- **Check**: T4, T5 (AC4, AC5)

### 12. email-hub `skills/piv-review-pr/SKILL.md` (change, about 20 lines)
- **Change**: as task 3; the constraint pass is at lines 93-97.
- **Check**: T4, T6 (AC4, AC6)

### 13. email-hub `skills/piv-commit/SKILL.md` (change, about 8 lines)
- **Change**: as task 4, at lines 28-32. Line 25 names the files in the plan's Tasks as well as "Files to
  Create/Modify".
- **Check**: T4 (AC4)

### 14. email-hub `skills/piv-fix-review-findings/SKILL.md` (change, 2 lines)
- **Change**: as task 5.
- **Check**: as task 5 (AC6)

### 15. email-hub `skills/piv-run-full-loop/SKILL.md` (change, 2 lines)
- **Change**: as task 6.
- **Check**: as task 6 (AC7)

### 16. email-hub `skills/piv-slice-epic/SKILL.md` (change, about 8 lines)
- **Change**: as task 7; same line numbers.
- **Check**: as task 7 (AC8)

### 17. email-hub `CLAUDE.md` at the repo root (change, 1 line)
- **Change**: line 72: `≤ 700 lines` becomes `≤ 300 lines`, and over it the ticket is split.
- **Check**: T7 (AC9)

### 18. email-hub `commands/parallel-plan.md` (change, 3 lines)
- **Change**: line 115: 700 becomes 300, and over it propose a split. The "exact code" step becomes instructions with
  `file:line`.
- **Check**: T7 (AC9)

### 19. email-hub `commands/fe-parallel-plan.md` (change, 3 lines)
- **Change**: as task 18, at line 120.
- **Check**: T7 (AC9)

### 20. email-hub `commands/be-planning.md` (change, 4 lines)
- **Change**: the same cap rule and step wording as task 18.
- **Check**: T7 (AC9)

### 21. email-hub `commands/fe-planning.md` (change, 4 lines)
- **Change**: as task 20.
- **Check**: T7 (AC9)

### 22. email-hub `commands/preflight-check.md` (change, 2 lines)
- **Change**: lines 9 and 27 read the plan's Tasks section (one block per file) as well as the old headings.
- **Watch**: edit in place. `skills/converter-fix/SKILL.md:41` cites `preflight-check.md:13`.
- **Check**: T8 (AC10)

### 23. email-hub `commands/fe-preflight-check.md` (change, 1 line)
- **Change**: as task 22, at line 9.
- **Check**: T8 (AC10)

### 24. email-hub `rules/deferred-items.md` (change, 2 lines)
- **Change**: lines 9 and 57 name the Tasks section as well as "Files to Create/Modify".
- **Check**: T4 (AC4)

### 25. email-hub `system-reviews/REMEDY-LEDGER.md` (change, 2 rows)
- **Change**: the two open rows that point at the planning skill's "Quality Criteria" and "AMENDMENTS template" point at
  its section 6. Both stay open.
- **Check**: T4 (AC4)

## Tests
**Seams**: the skill and command files as an agent reads them; nothing new.
**Set-up**: scratch copies of taxi at `bce15b9^` and email-hub at `3e9f6894`. Neither holds the old plan (`observed`).
The agents did not write the change and are not told the expected outcome.

| # | Seam | Behaviour | Expected value | Source of the value |
|---|---|---|---|---|
| T1 | new planning skill | re-plans taxi #317 at `bce15b9^` and email-hub CE-5 (#423) at `3e9f6894` | plan of 300 lines or fewer, or a split proposal | brief, TEST |
| T2 | T1's output | a second agent compares it with the ticket and the old plan, tagging each loss as ticket, plan body or amendment | no requirement lost; in a split, every requirement has a ticket | brief, TEST |
| T3 | `grep` over both planning skills | each lesson phrase named in task 1 is present | 1 or more hits each | ledger rows L1, L5, L7, L13, L14, L22, L26 |
| T4 | `grep` over live skills, commands, rules, `CLAUDE.md` | old headings | only lines about old-format plans, and unrelated uses, each listed | brief, TEST |
| T5 | `piv-implement` | an old-format plan is still followed | one line naming its own headings | brief, BUILD 3 |
| T6 | `piv-review-pr` | unrequested code; change over twice the expected size; a plan with no Expected size | High and blocking; Medium; size flag skipped | D5 |
| T7 | `grep -rnE '700' CLAUDE.md .claude/{skills,commands,rules}` in email-hub | the old cap | no line about plan length | brief, BUILD |
| T8 | both preflight commands | files are found in a new plan and an old one | both named; Step 2 still on line 13 | brief, BUILD |

## Acceptance
- [ ] AC1: the template alone cannot produce the old repetition, and a real ticket fits or splits (T1)
- [ ] AC2: no requirement of either ticket is lost (T2)
- [ ] AC3: every repo lesson in the brief's list is in section 7 of that repo's skill (T3)
- [ ] AC4: no live reader depends on an old heading (T4)
- [ ] AC5: old plans still work (T5)
- [ ] AC6: the two review flags exist, and a review fix does not trip them (T6, task 5 check)
- [ ] AC7: the full loop stops on a split or a plan-changing question (task 6 check)
- [ ] AC8: the slicing guidance agrees with the cap (task 7 check)
- [ ] AC9: no 700-line plan cap is left in email-hub, and all four planning commands carry 300 (T7)
- [ ] AC10: preflight reads both formats (T8)
- [ ] taxi: `pnpm turbo run typecheck lint test build --force --concurrency=4` is green
- [ ] email-hub: `record-gate.sh` (runs `make check-full`) exits 0 with `short_gate` false

## Coverage

| Task | Guard or behaviour, a few words | Needed by AC | Pinned by test or command |
|---|---|---|---|
| 1, 10 | over the cap: no plan, a split | AC1 | T1 |
| 1, 10 | lessons outside the template | AC3 | T3 |
| 2, 11 | old-format plan followed | AC5 | T5 |
| 3, 12 | size flag skipped without Expected size | AC5 | T6 |
| 3, 12 | two flags survive a deviation | AC6 | T6 |
| 5, 14 | fix added to the plan first | AC6 | task 5 check |
| 6, 15 | loop stops | AC7 | task 6 check |
| 10 | Deferred Items table always present | AC3 | T1 |
| 22, 23 | both formats read | AC10 | T8 |

## Open questions
- Q1: both gates need services or dependencies the new worktrees lack (Docker is not running, email-hub has no `.venv`
  or `cms/node_modules`). Default: start Docker and install dependencies inside the worktrees; leave `.env` files alone.
- Q2: a rewrite keeps fewer incident stories than the old skill (#107, #136, #137). Default: one clause per lesson; the
  full stories stay in taxi's `.claude/system-reviews/` and git.
