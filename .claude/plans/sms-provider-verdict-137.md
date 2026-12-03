# Feature: SMS provider verdict loop: run the handset day, fill the scorecard, switch or record why not (#137)

The following plan should be complete, but its important that you validate documentation and codebase patterns and task sanity before you start implementing.

Pay special attention to naming of existing utils types and models. Import from the right files etc.

> **Read this first: three framing facts.**
>
> 1. **#137's code is already on `main`.** PR #240 (`325f8e7`) shipped `BulkGateSmsProvider`,
>    `BudgetSmsProvider`, the `SMS_PROVIDER` selector, `sms:bakeoff` and the blank scorecard.
>    PR #241 (`710b298`) retired `'auto'` and wrote the switch procedure (`docs/runbooks/hetzner-deploy.md`
>    §5.4). PR #243 closed that loop. Plans: `.claude/plans/sms-provider-bakeoff-137.md`,
>    `.claude/plans/sms-provider-switch-137.md`. **This is the third and last loop: the verdict.**
>    It plans no new provider code. There is one script change, A1b: a 2-segment probe that #136 left the
>    instrument without. Otherwise, code changes only if the run disproves one of three `expected` claims (Phase C).
> 2. **Most of this loop is carried out by Linards, not an agent.** The decisive evidence is
>    delivery to real LMT, Tele2 and Bite SIMs from funded vendor accounts. The machine this plan was
>    written on has neither (the issue carries `blocked:hardware`). Agent tasks are the pre-run
>    checks, turning pasted results into the scorecard, any Phase C fix, the docs, and the issue
>    bookkeeping.
> 3. **The production box is a live system.** Any change to `/opt/taxi/.env` or a container is made by
>    Linards by hand, from a LIVE CHANGE block (global `CLAUDE.md` § Live systems;
>    `/Users/linardsberzins/Developer/gilchrist/docs/connections/live-wordpress-workflow.md`). No agent
>    task ssh-es, edits the box, or restarts anything. The permission deny list refuses `ssh`/`scp` anyway.

## Feature Description

#137 asks two things: an `observed` scorecard from real LV handsets, and then either a switch behind the
`SmsProvider` seam (with OTP and ride SMS both going through the new provider) or a recorded reason for
not switching. Everything needed to *produce* those already exists:

- the instrument: `services/api/scripts/sms-bakeoff.ts` (611 lines, dry run unless `--confirm`);
- the run sheet and the grid: `docs/research/sms-bakeoff-scorecard.md` (§ Prerequisites, § Steps, § Result, § Verdict);
- the switch: `docs/runbooks/hetzner-deploy.md` §5.4, steps 1-7, with steps 6-7 marked "owed to #137's verdict loop".

This loop runs the instrument, records the verdict, carries out (or declines) the switch, and closes #137.

## User Story

As **Linards, about to put real riders' OTPs through an SMS vendor**
I want **the vendor choice made from what actually arrived on LMT, Tele2 and Bite phones**
So that **the pilot's largest running cost is cut only if login SMS still arrives, from `SaktaCab`, intact, and the decision and its evidence sit in one file anyone can check.**

## Problem Statement

- The scorecard's 12 `observed` rows are blank. The Twilio account is a **trial** (`observed`: #13's
  body, line 36: "Twilio trial covers testing"), which cannot send from `SaktaCab` and reaches only
  console-verified numbers. So without this loop the pilot opens on a sender that real riders cannot receive.
- Three implementation facts are still `expected`, and only a live send settles them (see Phase C).
- **A criterion has appeared since the scorecard was written.** #272 (Jev reply sorting) says it is
  "Blocked on inbound SMS (provider choice in #137)". The scorecard has no row for receiving a
  rider's reply. Row 4 disqualifies any provider that drops the `SaktaCab` sender. Row 4 requires
  the `SaktaCab` alphanumeric sender. Twilio states that sender is one-way; BulkGate and BudgetSMS
  document no reply path for it (`vendor docs`, read 2026-12-02; A2 lists the sources). If neither
  accepts replies, the sender #137 picks cannot carry them, whichever vendor wins, and #272 needs a
  separate inbound number (Q1, resolved on that condition).

## Solution Statement

Four phases, gated by evidence:

- **A (agent, now):** check the instrument still runs on current `main`, add the two-way row from
  vendor docs, and record today's rates before the run so they can be compared on the day.
- **B (Linards, run day):** the scorecard's own § Prerequisites and § Steps, unchanged. This plan does
  not copy them. The bake-off plan kept that checklist in one file so that two copies cannot disagree.
- **C (agent, after the run):** fill the grid from the pasted rows, and fix a provider only if a
  pasted row disproves one of its `expected` assumptions.
- **D (branches on the verdict):** a **switch** goes through §5.4 as a LIVE CHANGE block that Linards
  carries out, then the agent records its results in the runbook. **No switch** means the reason goes
  into § Verdict and the paid-Twilio re-validation issue is filed.

## Out of Scope / Non-Goals

- Not included: an inbound-SMS webhook or any reply handling. That is #272 (Jev). This loop only *records*
  whether each vendor can receive replies (Task A2) and tells #272.
- Not included: the two volume levers (#137's own "Not in this ticket").
- Not changing: `smsProviderFactory`'s production refusal on `stub`, the `SMS_PROVIDER` enum, or the
  all-or-none credential groups in `services/api/src/common/config/sms-env.schema.ts`.
- Not changing: the Verdict rule in the scorecard. If Q1 changes it, Linards decides the change and it is
  recorded as an amendment here first.
- Not included: failover between vendors. §5.4 states "Selection, never failover" (`hetzner-deploy.md:243`).
- Not included: any agent action on the box.

## Feature Metadata

**Feature Type**: Enhancement (evidence + config switch); Bug Fix only if Phase C triggers
**Estimated Complexity**: Low for the agent; Medium overall (a human field day plus a live config change)
**Primary Systems Affected**: `docs/research/sms-bakeoff-scorecard.md`, `docs/runbooks/hetzner-deploy.md`; conditionally `services/api/src/features/auth/sms/{bulkgate-sms,budgetsms}.provider.ts` and their specs
**Dependencies**: three LV SIMs (LMT, Tele2, Bite); funded BulkGate and BudgetSMS accounts; a Twilio tier decision

## Related Work

**Implements**: https://github.com/linardsb/taxi/issues/137 · **Epic**: #1 (`docs/epics/sakta-cab.architecture.md`); parent deploy ticket #13

**Back-references**:

- `.claude/plans/sms-provider-bakeoff-137.md`: the instrument, the scorecard, the AC #6/#7 that it marked "owed by #137's handset day" (lines 625-626).
- `.claude/plans/sms-provider-switch-137.md`: §5.4 and its R13 ("the live half of §5.4 is written but never executed", line 960); Q6 (line 1115-1121) says the verdict loop files the paid-Twilio re-validation issue.

**Forward-references**:

- #272 (Jev reply sorting): blocked on the inbound path this loop's provider choice decides.
- #324 (SMS pay link): a new SMS template through the same seam; it inherits whichever vendor this loop binds.

---

## CONTEXT REFERENCES

### Relevant Codebase Files: READ THESE BEFORE IMPLEMENTING

- `docs/research/sms-bakeoff-scorecard.md` (all 119 lines). Why: the run sheet, the grid and the Verdict rule this loop fills. § Prerequisites and § Steps are **the** run procedure.
- `docs/runbooks/hetzner-deploy.md` lines 240-245 (env table, SMS rows), 413-490 (§5.4), 945-960 (§8.3 SMS refusals, verbatim). Why: the switch, its pre-step, its rollback, and the error text to match on a failed restart.
- `services/api/scripts/sms-bakeoff.ts` lines 40-130 (usage, flags, spend arithmetic), 283-315 (probe order: OTP first). Why: what the run prints and in what order.
- `services/api/src/features/auth/sms/bulkgate-sms.provider.ts` lines 100-140. Why: `countParts()` counts `part_id` entries matching `/_\d+$/` (line 136). The scorecard's row 11 settles this.
- `services/api/src/features/auth/sms/budgetsms.provider.ts` lines 80-140. Why: the reply parser accepts a bare `OK` or `OK <id> <price> <parts>` (line 104) and splits on whitespace (line 112). Step 2's `/testsms/` reply settles this.
- `services/api/src/features/auth/auth.service.ts` lines 190-199. Why: `sendOtp` failure releases the cooldown (line 194) and logs `err.message` verbatim (line 199). Both are still where the scorecard cites them (`observed` on `389f186`; `auth.service.ts` changed since #241, in #123/#269, but these lines did not move).
- `services/api/src/features/auth/sms/*.spec.ts`. Why: the spec patterns any Phase C fix mirrors.

**Drift since #241** (`observed`, `git log --oneline 710b298..HEAD` over `features/auth`, the script, `common/config`, the scorecard and `packages/shared/src/seams`): three commits, all in `features/auth` outside `sms/`. They are #123 (`025c31f`), #269 (`5ef840a`) and #17 (`7ee13e5`). None touch the providers, the script, the selector or the scorecard.

### New Files to Create

- None in the default path. Phase C creates no files. It edits an existing provider and its spec only if triggered.

### Relevant Documentation: READ BEFORE THE TASK THAT NEEDS IT

The vendor pages actually read are listed in A2 and A3 (opened 2026-12-02, HTTP 200). BulkGate's `help.bulkgate.com/docs/en/inbox.html` now 301-redirects to `bulkgate.com/en/helpdesk/reporting/inbox/`. The URLs below are landing pages.

- BulkGate pricing and API docs (https://www.bulkgate.com/en/pricing/, https://help.bulkgate.com/docs/en/). Why: rows 12-15, the two-way row (Task A2).
- BudgetSMS pricing and HTTP API spec V2.7 (https://www.budgetsms.net/). Why: same rows; also `/testsms/` and whether inbound virtual numbers exist.
- Twilio SMS pricing for Latvia (https://www.twilio.com/en-us/sms/pricing/lv) and phone-number availability for LV. Why: same rows; whether Twilio can rent an LV number that receives SMS at all.
- `docs/research/hosting-sms-cost-research.md` §4.1, §4.2, §4.4. Why: the 2026-08-14 baseline rates and the "price is the tiebreaker" rule.

### Patterns to Follow

- **Provenance on every figure** (repo `CLAUDE.md`): each scorecard cell is `observed` (with run date and round), `vendor docs` (with the URL and date read), or blank. Never "100%". Rows 1-3 are `n/3` (scorecard line 37).
- **One copy of a checklist.** Prerequisites live in the scorecard only (bake-off plan line 589-592). This plan cites them by section and does not repeat them.
- **LIVE CHANGE block** for any box step (workflow doc § The LIVE CHANGE block). Fields that cannot be filled from what Linards has shown get asked for, and no steps are given until they are.
- **Phase C fix shape**: mirror the existing provider specs. Injectable `fetchFn`, a fixture reply body, and expected + edge + failure cases (repo `CLAUDE.md` § Hard rules).

---

## IMPLEMENTATION PLAN

### Phase A: Pre-run checks (agent, performable now)

Confirm that the instrument works on current `main` and close the vendor-docs gaps, so the run day costs only segments.

### Phase B: Handset day (Linards)

**Depends on:** Phase A merged or at least run. Prerequisites from the scorecard: three SIMs, two funded accounts, the Twilio tier.

### Phase C: Fill the grid and settle the `expected` claims (agent)

**Depends on:** Phase B's pasted stdout and handset observations.

### Phase D: Verdict branch

**Depends on:** Phase C. D-switch and D-hold are mutually exclusive. D-common runs in both cases.

---

## STEP-BY-STEP TASKS

Work in a worktree off `origin/main` (repo `CLAUDE.md` § Concurrent sessions). Branch: `docs/sms-verdict-137`, later renamed `feature/sms-verdict-137` (the PR branch).

### A1. VERIFY the instrument on current `main`

- **IMPLEMENT**: Run the provider specs. Then run a dry run with placeholder recipients. It must print the matrix and its derived spend, list each vendor as available or skipped, and send nothing.
- **Facts read from the source** (`sms-bakeoff.ts`):
  - The script does **not** load any env file. It parses `process.env` through the real `envSchema` (line 261) and exits 1 with "the environment does not parse" if the shell lacks the schema's required vars (lines 262-272). So the shell must have sourced the root env file first (usage note, lines 86-89).
  - Without `--confirm` it prints the plan and returns at line 329 ("DRY RUN — nothing was sent"). That is *before* the zero-provider check at line 335, so a dry run with no vendor available still exits 0.
  - Availability comes from `selectProviders(env, testsms)` (line 315). If the root env file holds the trial `TWILIO_*` trio, **Twilio shows as available** and the two candidates as skipped. That is the expected pre-funding state, not a fault.
- **GOTCHA**: The repo hook (`.claude/hooks/pre_tool_use.py:42-52,182`) blocks any Bash command whose text matches `.env` or `process.env`. It exempts a command containing `.env.example`. So source the **committed template**, never the root env file. The template parses under `envSchema` outside production and holds no vendor credentials. That makes all three vendors skipped, and the dry run proves the instrument with zero secrets.
- **GOTCHA**: Run under Node 20 (`nvm use`). The observed run below used Node v26.13.1 and still passed, but the repo's CI parity is Node 20 (root `CLAUDE.md` § Commands).
- **VALIDATE** (both `observed` 2026-12-02 on `389f186`, during planning; re-run them, they should repeat exactly):
  - `pnpm --filter @taxi/api exec jest src/features/auth/sms src/features/auth/auth.module.spec.ts` → `Test Suites: 4 passed, 4 total` / `Tests: 37 passed, 37 total`.
  - `(set -a; . ./.env.example; set +a; BAKEOFF_LMT=+37120000001 BAKEOFF_TELE2=+37125000002 BAKEOFF_BITE=+37126000003 pnpm --filter @taxi/api sms:bakeoff; echo "exit=$?")` → `mode: dry run`, `providers: none`, three `skipped:` lines (budgetsms, bulkgate, twilio: `*_* not set`), `0 segments total`, the line-329 banner, `exit=0`.
  - **The populated path**, with dummy credential groups that pass `sms-env.schema.ts`'s shape checks. These are not secrets, and nothing sends without `--confirm`: `(set -a; . ./.env.example; set +a; TWILIO_ACCOUNT_SID=ACdummy0000 TWILIO_AUTH_TOKEN=dummytoken TWILIO_FROM_NUMBER=SaktaCab BULKGATE_APPLICATION_ID=1 BULKGATE_APPLICATION_TOKEN=dummytoken BULKGATE_SENDER_ID_VALUE=SaktaCab BUDGETSMS_USERNAME=dummy BUDGETSMS_USERID=1 BUDGETSMS_HANDLE=dummyhandle BUDGETSMS_FROM=SaktaCab BAKEOFF_LMT=+37120000001 BAKEOFF_TELE2=+37125000002 BAKEOFF_BITE=+37126000003 pnpm --filter @taxi/api sms:bakeoff; echo "exit=$?")`. Observed 2026-12-02, **before A1b**: `providers: budgetsms, bulkgate, twilio`; 9 matrix rows; **every probe `segments 1`** (`otp_code` GSM-7, both `driver_assigned` UCS-2); `27 segments total`; `exit=0`. **That is the defect A1b fixes.**
- **SATISFIES**: AC1 (instrument proven before money is spent)

### A1b. ADD a forced 2-segment probe to `sms-bakeoff.ts` (fixes a gap introduced by #136)

- **Why**: #240 built the scorecard around `driver_assigned` being 2 segments (script header lines 54-66: "LV `driver_assigned` (2 segments)"). #136 (PR #245, `5e45d49`, "bill the two linked rider SMS as one segment") later shortened the templates (`lv.ts:24`, `ru.ts:16`). The A1 dry run above shows every probe is now 1 segment. **Rows 7, 10 and 11 therefore have no probe**: concatenation, 2-segment latency, and BulkGate's `part_id` shape on a multi-part send would all go unmeasured on the run day, and C2 could not settle. Multi-part sends are still coming: #324's planned pay-link SMS will carry a Stripe Checkout URL, which is long.
- **IMPLEMENT**: In `services/api/scripts/sms-bakeoff.ts`:
  - Add `PROBE_PARAMS_2SEG`, a copy of `PROBE_PARAMS` (line 150) with `link` set to a fixed, Checkout-shaped URL (e.g. `https://checkout.stripe.com/c/pay/cs_test_` plus a fixed filler). Make it long enough that the LV body is **71-134 characters**, which is UCS-2's two-segment range (`derived`: one UCS-2 segment holds 70 characters; concatenated segments hold 67 each, so 2 × 67 = 134).
  - Add a probe `{ label: 'driver_assigned_lv_2seg', body: formatMessage('lv', 'sms.driver_assigned', PROBE_PARAMS_2SEG) }` after `driver_assigned_lv`, in **every** round. Row 10 is a median across rounds, as the old 2-segment LV probe was.
  - Keep **OTP first** (lines 293-296).
  - Rewrite the header's DERIVED SPEND and RUN CEILING paragraphs (lines 54-85) to the new matrix, with today's A3 rates (see below). Mark them `derived` and state the condition.
  - Update the rate constants to match the header: `RATE_USD_PER_SEGMENT_TWILIO` 0.0801; `RATES_OBSERVED_ON = '2026-08-14'` becomes `RATES_READ_ON = '2026-12-02'`; the printed provenance line says `vendor docs`. Otherwise the dry run prints a spend that contradicts the header. (Amended at implementation, D1.)
- **New matrix** (`derived`, assuming the dry run shows `segments 2` for the new probe), per provider across 3 operators:
  - Round 1: OTP 1 + LV 1 + LV-2seg 2 + RU 1 = 5 segments × 3 = **15**, in 12 sends.
  - Rounds 2-3: 1 + 1 + 2 = 4 × 3 = **12** each, in 9 sends.
  - Total **39 segments** in 30 sends.
- **Spend** at A3's 2026-12-02 rates (`derived`):
  - BulkGate 39 × €0.0311 = €1.21.
  - BudgetSMS 39 × €0.045 = €1.76. Worst case, if every LMT send prices as MNC 10 at €0.077: 13 × 0.077 + 26 × 0.045 = €2.17.
  - Twilio 39 × $0.0801 = $3.12.
  - **Worst-case total €6.51** at EUR/USD 1.0, plus ≤ €0.19 for the three failure probes (€0.0311 + €0.077 + $0.0801).
- **GOTCHA**: Do not lengthen `PROBE_PARAMS` itself. The single-segment LV probe is the real production shape after #136, and it must stay measured.
- **GOTCHA**: The script has no spec ("NOT A TEST", header lines 69-71). It is held to typecheck and lint, and its proof is the dry run.
- **VALIDATE**: the populated dry run from A1 → 12 matrix rows; `driver_assigned_lv_2seg` shows `UCS-2 | 2`; the other three show 1; `45 segments total` (`derived`: 15 per provider × 3). Then `--round 2` → 9 rows, `36 segments total` (12 × 3). Then `pnpm --filter @taxi/api typecheck lint`.
- **ALSO UPDATE** `docs/research/sms-bakeoff-scorecard.md`:
  - Rows 7, 10 and 11 name `driver_assigned_lv_2seg` as their probe.
  - Prerequisite "~€2 credit per account" becomes **"≥ €3 on BulkGate, ≥ €4 on BudgetSMS, ≥ $5 on Twilio"**, covering the run, one failure probe and one retried round 1 (55 segments): BulkGate 55 × €0.0311 = €1.71; BudgetSMS worst case 19 × €0.077 + 36 × €0.045 = €3.08; Twilio 55 × $0.0801 = $4.41 (`derived`, 2026-12-02 rates). The first draft's €3 / $4 did not cover a retried round. (Amended at implementation, D2.)
  - Rows 5 and 6 name probes by label (`driver_assigned_lv`, `driver_assigned_ru`) instead of "probe 2" / "probe 3", which the new probe renumbered. (D3.)
  - The § Steps text "The 2-segment probes" names the new probe.
- **SATISFIES**: AC1, AC3 (rows 7, 10, 11 become fillable), AC4 (C2 gets its multi-part array)

### A2. ADD a two-way row to the scorecard (vendor docs)

- **IMPLEMENT**: Add row 17 to the informational table: **"Rider can reply: inbound SMS to an LV-reachable number, and whether a reply to the alphanumeric sender is possible"**, provenance `vendor docs`. For each vendor record two things: (a) is an inbound or virtual number offered that LV phones can text, at what monthly cost; (b) can a reply reach us when the outbound sender is `SaktaCab`. Give the URL and the date read for each cell. Below the table, add one paragraph naming #272 and stating whether rows 4 and 17 can both be satisfied by one vendor setup (e.g. alphanumeric outbound plus a separate inbound number).
- **Cell contents** (`vendor docs`, read 2026-12-02 during planning; copy them with these URLs, and re-open a URL only if its page has moved):

  | Vendor | Inbound / reply path | Reply to a `SaktaCab` sender | Source |
  |---|---|---|---|
  | Twilio | Latvia guidelines: "Two-way SMS supported: **No**". LV pricing lists only "International Numbers … Starting at $1.15/mo", with the inbound column blank | No. Alphanumeric is "Can only be used to send SMS" | twilio.com/en-us/guidelines/lv/sms; twilio.com/en-us/sms/pricing/lv |
  | BulkGate | "Own number" is replyable ("The recipient can reply or call you on it"), but that reply "arrives on your phone rather than in the Inbox". The Inbox receives replies for system-number senders "that support two-way SMS in the destination country". The LV price list shows a "Two-way" entry with no flags, so **LV inbound is unconfirmed** | Not stated (text sender: no reply support described) | bulkgate.com/en/helpdesk/sms/sender-type/; bulkgate.com/en/helpdesk/reporting/inbox/; bulkgate.com/en/pricing/sms/lv/ |
  | BudgetSMS | Not stated. The site and its HTTP API cover outbound sending only | Not stated | budgetsms.net; budgetsms.net/sms-gateway-pricing/lv/latvia/ |

  **The paragraph's conclusion (Q1, resolved):**
  - Row 4 requires the `SaktaCab` alphanumeric sender. It is one-way on Twilio (stated: "Can only be used to send SMS"); BulkGate and BudgetSMS document no reply path for a text sender.
  - So, **if** neither of those two accepts replies to `SaktaCab`, the sender #137 chooses cannot carry replies, whichever vendor wins. #272 then needs a separate inbound number, and its inbound decision does not depend on this verdict. The reply-to-`SaktaCab` question goes to BulkGate support with the system-number one.
  - Inbound per vendor: **Twilio, explicitly no** (LV two-way "No"). **BulkGate, unconfirmed.** Its helpdesk names a system number and an own number as two-way-capable sender types, but its LV price list shows no two-way flags, so this is the lead to ask BulkGate support about for #272. **BudgetSMS, not stated.**
  - Row 17 is informational and does not vote.
- **GOTCHA**: Do **not** edit § Verdict. Row 17 informs and does not vote (Q1). If Linards overrides Q1, record it under AMENDMENTS first.
- **VALIDATE**: `git diff docs/research/sms-bakeoff-scorecard.md`: only the new row and its paragraph; every new cell has a URL and the date 2026-12-02.
- **SATISFIES**: AC2

### A3. RECORD pre-run rates and fill row 15

- **IMPLEMENT**: Under § Result, add a dated line, "Pre-run rates read 2026-12-DD", giving the per-segment LV rate for each vendor with its URL. Fill row 15 (support in EU hours) from vendor docs: Twilio 24/7 only on a paid plan, free Developer plan "Estimated 3 business days" (twilio.com/en-us/support-plans); BulkGate free portal-form support, hours not stated (bulkgate.com/en/helpdesk/general-information/support/); BudgetSMS hours not stated, `/contact/` 404 (budgetsms.net). Read 2026-12-02 at implementation (D5). **Leave row 12 blank.** Row 12 is re-observed on the run day (Step 9), and filling it now would turn a pre-run reading into a run-day `observed` figure.
- **Pre-run rates** (`vendor docs`, read 2026-12-02 during planning), per segment to Latvia, excluding VAT:
  - **BulkGate €0.0311** for every LV operator and sender type (bulkgate.com/en/pricing/sms/lv/). Unchanged from §4.1's 2026-08-14 figure.
  - **BudgetSMS €0.045** to LMT, Tele2 and Bite, with a second LMT entry (MNC 10) at €0.077 (budgetsms.net/sms-gateway-pricing/lv/latvia/, "Prices last updated: 2026-11-18"). That page also states "Alphanumeric sender ID: Yes", "Sender ID registration: Not required".
  - **Twilio $0.0801** for alphanumeric and international numbers, "Pricing current as of November 2026" (twilio.com/en-us/sms/pricing/lv). That is up from §4.1's $0.0715: `derived` (0.0801 − 0.0715) / 0.0715 = +12.0%.
- **Add one consequence line under the rates:** BudgetSMS is dearer than BulkGate on every LV operator (`derived`: €0.045 / €0.0311 = 1.45×, at these rates). So under § Verdict's tiebreak rule BudgetSMS can win only if BulkGate does not qualify under the Verdict (rows 1-8, row 16 aside), at these rates. Do **not** re-derive the €15.15 / $34.82 pilot month; the run day re-reads row 12.
- **GOTCHA**: Twilio's LV guidelines say alphanumeric pre-registration is "Not Required" and the dynamic sender is preserved ("Yes"). Record that in its own paragraph under § Result (row 13 is delivery receipts; amended at implementation, D4). It means a **paid** Twilio account can send as `SaktaCab` without an LV registration step, which is the D-hold issue's premise.
- **VALIDATE**: each figure has a URL and a date; row 12 is still empty.
- **SATISFIES**: AC2

### A4. OPEN PR 1 (Phase A)

- **IMPLEMENT**: This loop ships **two PRs**. PR 1 carries Phase A and merges before the run day. PR 2 (D-common) carries the verdict. `piv-commit`, then `piv-create-pr`. The PR opens as a draft and CI's `ready` job flips it when the gate is green (`docs/runbooks/pr-gate.md:4,51`); the author never marks it ready. The body says "Refs #137", never "Closes", and lists Q1 and Q2 for Linards.
- **GOTCHA**: A "Refs" body still closed #13 once, **on merge** (#13's reopen comment). So the check below runs after PR 1 merges, not when it opens.
- **VALIDATE**: before opening, PR 1 carries A1b's script change, so it runs the full gate: `pnpm turbo run typecheck lint test build --force --concurrency=4` must be green. After merge, `gh issue view 137 --json state` → OPEN. If CLOSED, `gh issue reopen 137` with a comment naming PR 1.
- **SATISFIES**: AC2

### B. HANDSET DAY (Linards)

- **IMPLEMENT**: the scorecard's § Prerequisites (every box ticked), then § Steps 1-9 in order. Paste every stdout row into § Raw run log unedited, and fill the handset columns within ~10 minutes of each round (scorecard line 60).
- **GOTCHA**: The Twilio tier is **trial** as of #13's body. On a trial the three numbers must be console-verified (Step 4), and § Verdict allows only its two trial forms.
- **GOTCHA**: Prerequisite 2 ("accounts the production deploy is not using"). If the box already runs Twilio for real users, the bake-off uses a separate Twilio project or none. A mid-run `low_credit` on a shared account fails real OTPs and releases the resend cooldown (`auth.service.ts:194`).
- **GOTCHA**: If Q1 answers "two-way matters", add one manual check per vendor that offers an inbound number: reply from each SIM and record whether it arrives (dashboard or webhook log). This is a new step 10; confirm it with Linards before the day, not during it.
- **VALIDATE**: § Raw run log has **30 rows** per vendor and 90 in total. `derived` after A1b: round 1 is 4 probes × 3 operators = 12 sends, rounds 2-3 are 3 × 3 = 9 each, so 12 + 9 + 9 = 30. This assumes no vendor was skipped. The log also has one failure-probe line per vendor.
- **SATISFIES**: AC3

### C1. FILL the grid from the raw log

- **IMPLEMENT**: Rows 1-11 and 12 from the pasted log and Linards' handset notes. Rows 1-3 as `n/3`. Rows 9-10 as medians to the nearest 5 s (scorecard line 43). Row 8 is the thrown `Error.message` verbatim, which must contain no phone number (the leak pin; `auth.service.ts:199` logs it verbatim). Fill the header line: run date, run by, rates re-observed on, Twilio tier.
- **GOTCHA**: A cell Linards did not observe stays blank with a reason ("not sent: credit"). Never fill it from a vendor page.
- **VALIDATE**: `grep -nE "^\| ([1-9]|1[0-2]) \|.*\| observed \|" docs/research/sms-bakeoff-scorecard.md | grep -E "\|\s*\|"` → no output. Each of rows 1-12 must have all three vendor cells non-empty (a value, or a blank-with-reason). The pattern catches an empty cell in any column, not only Twilio's.
- **SATISFIES**: AC3

### C2. SETTLE row 11: BulkGate segment count (conditional fix)

- **IMPLEMENT**: Compare the raw `part_id` array (row 11, copied from the `partId` field of the `auth.sms.bulkgate_sent` log line, since the pasted rows carry only the count) with `countParts()` (`bulkgate-sms.provider.ts:123-136`). If the `driver_assigned_lv_2seg` probe's array gives a count of 2 under `/_\d+$/`, and a 1-segment probe's array gives 1, write "confirmed" in row 11's note and stop. If not, fix `countParts()` to match the observed shape and add the observed array as a fixture in `bulkgate-sms.provider.spec.ts`, with an expected case (the observed 2-part array), an edge case (1 part) and a failure case (missing or non-array `part_id` counts 0 or 1, whichever the current spec pins).
- **GOTCHA**: The count feeds the "SMS spend €/week" ledger row (line 110). An off-by-one doubles or halves the reported spend, not the bill.
- **VALIDATE**: `pnpm --filter @taxi/api test -- bulkgate`. If a fix was made, revert the fix with the new fixture in place and record that the expected case goes red, then restore it.
- **SATISFIES**: AC4

### C3. SETTLE Step 2: the BudgetSMS `/testsms/` reply shape (conditional fix)

- **IMPLEMENT**: Record the verbatim `/testsms/` reply in the scorecard's Step 2 row. If it is `OK` or `OK <id> <price> <parts>`, write "confirmed". If it is anything else, the parser (`budgetsms.provider.ts:104-112`) reported a dry-run failure for a working credential. Add the observed reply as a fixture to `budgetsms.provider.spec.ts` and widen the success check to it, with expected, edge and failure cases. The `ERR`-on-200 pin (line 82-98) must stay green.
- **VALIDATE**: `pnpm --filter @taxi/api test -- budgetsms`.
- **SATISFIES**: AC4

### C4. SETTLE Step 8: are failure probes charged

- **IMPLEMENT**: From each vendor's balance before and after Step 8 (Linards reads them), replace Step 8's "expected not to charge, not sourced" with the observed charge per vendor. Docs only.
- **VALIDATE**: Step 8's row has no "not sourced" left.
- **SATISFIES**: AC4

### C5. WRITE § Verdict

- **IMPLEMENT**: Apply the existing rule to the grid. Write one of the two trial-form verdicts (§ Verdict, "two legal forms"). For BudgetSMS, record the row-16 decision (a) or (b), with no blank. If Q1 made row 17 vote, apply it as amended.
- **VALIDATE**: The verdict names a vendor or states "no candidate qualified", and cites the row numbers that decided it.
- **SATISFIES**: AC5

### D-switch. LIVE CHANGE: Linards switches the box (only if C5 says "Switch to X")

- **IMPLEMENT**: Before anything else, ask Linards whether the box is deployed (Q2).
  - **Box not yet deployed**: no live change. Update the §3 env template row (`hetzner-deploy.md:243`) so that the value is X, and update the trial note on line 240. **Then prove the binding without a box.** The bake-off script builds providers itself, so it does not prove the factory binds X for both paths. Use #241's recipe instead (`hetzner-deploy.md` ~lines 926-935): build the production image from `services/api/Dockerfile` and boot it with `NODE_ENV=production` on the `taxi_default` network against a scratch database. Give it `SMS_PROVIDER=X` and X's funded credentials. Then (a) count `auth.sms.provider_bound` in `docker logs` → **2**, both naming X (§5.4 step 5); (b) request one real OTP through the auth OTP endpoint to Linards' own SIM and record the sender and body as seen. A local container is not a live system, but the credentials are Linards', so he runs the commands that hold them. This stands in for §5.4 steps 5-6. Step 7, the live rollback, stays marked untested.
  - **Box deployed**: write a LIVE CHANGE block, adapted from the workflow doc, and give steps only once every field is filled from what Linards has shown:
    ```
    LIVE CHANGE
    Site / system:   Hetzner box <host>, /opt/taxi compose stack (api service)
    Target file:     /opt/taxi/.env  (confirmed by: `ls -l /opt/taxi/.env` output sent at hh:mm)
    Lines written:   X's credential group (3 keys, or 4 for budgetsms); SMS_PROVIDER=<x>
    Never touched:   the outgoing vendor's group (it is the rollback), every non-SMS line
    Backup first:    cp /opt/taxi/.env /opt/taxi/.env.bak-<date>  taken at hh:mm
    Rollback:        §5.4 step 7: SMS_PROVIDER back to the old kind, up -d --wait api, step 5 count shows 2 old-kind lines
    Check after:     §5.4 step 5 → exactly 2 `auth.sms.provider_bound` lines naming <x>; /health answers; step 6 live OTP per operator
    ```
    Then §5.4's one-time pre-step (if the box has no `SMS_PROVIDER` line), then steps 1-7 as written. The change window follows the workflow doc's rule: not Friday to Sunday.
  - **Rollback rehearsal (closes R13's "live rollback untested").** Do it before the pilot opens, while no rider depends on SMS. After step 5 passes on X, carry out step 7 for real: flip back to the old kind, `up -d --wait api`, and count → 2 lines naming the old kind. Then flip forward to X again and count → 2 lines naming X. That exercises the rollback on the real box, not just in a container. The one thing it does not cover is a rollback under rider traffic, and that needs no rehearsal: the mechanism is the same restart, and there is no traffic until the pilot.
  - **Both branches**: before the live change, rehearse steps 3-5 and 7 in the local production container (the not-deployed branch's recipe). A typo in the env line is then found off the box.
- **GOTCHA**: Step 5 expects **2** log lines, because `AuthModule` and `NotificationsModule` each bind the factory. **One line means only one SMS path switched**: roll back, do not investigate in production (`hetzner-deploy.md` §5.4 step 5). This count is the evidence for #137's "OTP + ride SMS both go through it".
- **GOTCHA**: The agent writes the block and records results; it never runs a box command. The deny list refuses `ssh` regardless.
- **VALIDATE**: Linards pastes the step 5 output (2 lines, both naming X) and the step 6 handset result per operator.
- **SATISFIES**: AC6

### D-switch-docs. RECORD the switch results (agent)

- **IMPLEMENT**: In §5.4, change steps 6 and 7 from "Owed to #137's verdict loop, not performed here" to `observed` with the date and what Linards reported. If the rollback was not exercised live, say that plainly and keep it marked untested. Update line 240's trial note. Update §9's known-broken row ("SMS reaches verified numbers only | Twilio trial | #137", line 994): remove it, or restate it if Twilio stays on trial for a non-OTP path.
- **VALIDATE**: `git grep -n "Owed to #137" docs/` → nothing, or only lines stating why a step stays untested.
- **SATISFIES**: AC6

### D-hold. RECORD the reason and file the re-validation issue (only if C5 says "no candidate qualified")

- **IMPLEMENT**: § Verdict carries the reason, with row numbers. `gh issue create` the paid-Twilio re-validation: upgrade the account, register or confirm the `SaktaCab` alphanumeric sender for LV, and re-run rows 1-8 for Twilio only through `sms:bakeoff`. Labels: `blocked:hardware`, `post-demo`; parent #13. Put its number in § Verdict and in `hetzner-deploy.md:240`.
- **GOTCHA**: The switch plan's Q6 (line 1115-1121) found no such issue. Re-check with `gh issue list --state open --search "Twilio"` before filing, to avoid a duplicate.
- **VALIDATE**: `gh issue view <N>` exists; the scorecard cites it.
- **SATISFIES**: AC5

### D-common. CLOSE OUT

- **IMPLEMENT**: Comment on #272 with these points:
  - #137 binds an alphanumeric `SaktaCab` sender. Twilio states it is one-way; BulkGate and BudgetSMS document no reply path. If neither accepts replies to it, #272's "Blocked on … provider choice in #137" does not hold.
  - On that condition #272 needs its own LV-reachable inbound number. Twilio has none in LV. BulkGate's system number is the unconfirmed lead; BulkGate support is asked about it and about replies to `SaktaCab`. BudgetSMS states nothing.
  - Link the scorecard's row 17.

  Do not edit #272's body. PR 2: `piv-commit`, then `piv-create-pr`; CI's `ready` job flips it. The body says **"Closes #137"** only when C5 is written and either D-switch-docs or D-hold is done; otherwise "Refs #137".
- **GOTCHA**: Any number copied into the PR body is re-read from the scorecard, not from this plan (repo `CLAUDE.md`: numbers are inherited, not audited).
- **VALIDATE**: `pnpm turbo run typecheck lint test build --force --concurrency=4` green **if** C2 or C3 changed code; otherwise `pnpm check` (docs-only diff). Then `gh pr checks`.
- **SATISFIES**: AC7

---

## TESTING STRATEGY

### Unit Tests

Only if C2 or C3 fires: a fixture from the **observed** vendor reply (pasted from the run, never invented), with expected + edge + failure cases, mirroring the existing `*.provider.spec.ts` (jest, injectable `fetchFn`). Each fix is proven by reverting it and watching the new expected case go red.

### Integration Tests

None new. No socket, room or `features/realtime` change. That OTP and ride SMS both bind the factory is already pinned by #241's specs. Live, it is proven by §5.4 step 5's count of two.

### Edge Cases

| Edge case | Verified where |
|---|---|
| A vendor runs out of credit mid-round | Probe order is OTP-first (script 293-296); scorecard cell left blank with "not sent: credit" (C1) |
| Sender shows as a number on one operator only | Row 4 per operator; disqualifies (§ Verdict) |
| 2-segment message arrives split | Row 7; recorded, does not disqualify alone |
| `part_id` shape differs from the regex | C2, `bulkgate-sms.provider.spec.ts` |
| `/testsms/` reply not `OK…` | C3, `budgetsms.provider.spec.ts` |
| Failure message contains the destination number | C1 row 8 check; would be a leak through `auth.service.ts:199`. If seen, it is a Phase C fix with a leak-pin spec |
| Only one `provider_bound` line after the switch | D-switch, §5.4 step 5 → roll back |
| Best vendor cannot receive replies | A2 row 17 + Q1 |

---

## VALIDATION COMMANDS

### Level 1: Syntax & Style

`pnpm check` (docs-only diff), or the full gate if code changed:
`pnpm turbo run typecheck lint test build --force --concurrency=4`

### Level 2: Unit Tests

`pnpm --filter @taxi/api test -- sms`

### Level 3: Integration Tests

None added. If the full gate runs, set `REDIS_TEST_URL` and `COMPOSE_PROJECT_NAME=taxi` in a worktree (repo `CLAUDE.md` § Commands).

### Level 4: Manual Validation

1. A1's dry run (performable now, no credentials).
2. Phase B, the scorecard's Steps 1-9. **Performable only with three LV SIMs and two funded accounts.** Those are Linards' to provide, which is why this loop exists separately.
3. D-switch step 5 and step 6. Performable only on a deployed box, by Linards.

---

## ACCEPTANCE CRITERIA

The property behind #137's handset AC is "does a message sent through vendor X's LV route arrive on a phone on operator Y, from `SaktaCab`, intact". Oracles weighed:

- **Android emulator** (`adb emu sms send`). It does not answer the property: the console builds its own PDU and never touches a vendor's route or a carrier's SMSC.
- **Vendor delivery receipts (DLRs)**. They answer it weakly for delivery (rows 1-3) and not at all for sender display or rendering (rows 4-7). They still need funded accounts and real LV numbers we are allowed to text, which means the same SIMs.
- **`NSDataDetector` or a local harness**. Neither has a carrier leg.

None remains, so the handset leg is unperformable on this machine. It is not filed as a separate ticket: it **is** #137's remaining scope, and #137 stays open until it is done.

- [ ] **AC1**: The instrument runs on current `main`: provider specs green, the dry run sends nothing (A1). *Agent, now.*
- [ ] **AC2**: The scorecard has row 17 (two-way) and the pre-run rates with URLs and dates; § Verdict is untouched (A2, A3). *Agent, now.*
- [ ] **AC3**: Rows 1-12 are filled `observed` from one run day on real LMT, Tele2 and Bite handsets, with the raw log pasted (B, C1). *Linards + agent. Owed by #137 itself.*
- [ ] **AC4**: Each of the three `expected` claims (row 11, Step 2, Step 8) is confirmed or fixed with an observed-fixture spec (C2-C4).
- [ ] **AC5**: § Verdict is written in one of its legal forms; for BudgetSMS, row 16 is decided; for "no candidate", the re-validation issue is filed and cited (C5, D-hold).
- [ ] **AC6**: If switching: §5.4 step 5 shows 2 lines naming the new vendor (OTP and ride SMS both bound), step 6 has an observed OTP per operator, and the runbook records both (D-switch, D-switch-docs). If the box is not deployed, the local production-container run counts for steps 5-6. *Live or credentialed steps by Linards.*
- [ ] **AC7**: #272 is told the inbound outcome; the PR closes #137 only after AC5 and AC6 or D-hold (D-common).
- [ ] The validation command for the diff's type is green (Level 1).

---

## COMPLETION CHECKLIST

- [ ] A1-A4 done, draft PR open, "Refs #137"
- [ ] Q1 and Q2 answered by Linards before the run day
- [ ] Run day complete; raw log pasted unedited
- [ ] Grid, Phase C claims and Verdict filled
- [ ] Switch carried out and recorded, or the reason and re-validation issue recorded
- [ ] Gate green; PR body numbers re-read from the scorecard

---

## OPEN QUESTIONS / ASSUMPTIONS

- **Q1: Does receiving rider replies vote in the verdict? Resolved: no, on one condition.** Row 4 requires `SaktaCab`. Twilio states an alphanumeric sender is one-way; BulkGate and BudgetSMS document no reply path for one, which is silence, not a statement. If neither accepts replies to `SaktaCab`, the sender #137 binds cannot carry a reply, and inbound for #272 is a separate number in every outcome. BulkGate support is asked the reply question; a yes reopens Q1. Per vendor: Twilio explicitly has none in LV; BulkGate's system number is unconfirmed; BudgetSMS states nothing. That separate number's vendor can be chosen independently of this verdict, and #272 is told so (D-common). Linards can override this; if he does, it goes under AMENDMENTS before C5.
- **Q2: Is the Hetzner box deployed? Non-blocking.** D-switch specifies both branches in full (template edit plus a local production container, or a LIVE CHANGE with a rollback rehearsal). The implementer asks at D-switch, not before. Prerequisite 2 (separate accounts) is asked on the run-day checklist the scorecard already has.
- **Q3: "Prompt sheet step 14". Non-blocking.** It is not in the repo (`observed`: `git grep -i "prompt sheet"` empty, 2026-12-02). It is an external run-sheet reference. If it adds run-day steps, they go into the scorecard's § Steps before Phase B. Nothing in Phases A, C or D depends on it.
- **Assumption**: the Twilio tier is still trial (`observed` only from #13's body line 36). If it has been upgraded, § Verdict's "keep Twilio" form becomes available and D-hold files no issue. Both outcomes are specified.
- **Assumption**: the rates read on 2026-12-02 (A3) may move before the run day. Row 12, re-read on the day, is the binding figure.

### Residual risk (cannot be closed by planning)

The decisive evidence, rows 1-8, needs three LV SIMs and funded accounts. No substitute answers the property (see ACCEPTANCE CRITERIA). That bounds **when** #137 closes, not whether this plan executes correctly: every agent task now has an observed or fully specified expected result.

## NOTES (open canvas)

**Why a plan for a mostly-human loop.** Two earlier loops each ended with "owed to the verdict loop". Without a plan, the owed items (three `expected` claims, §5.4 steps 6-7, the Q6 issue, #272's dependency) sit across three files and are easy to drop. This plan is the list of them.

**Why no new instrument work.** A1 is the only check. #241 is the last commit to touch the providers, the script and the selector, and the three later `features/auth` commits did not touch `sms/`. Changing the script before it has run once would create a fourth thing to verify on the day.

**Run cost** is re-derived in A1b: 39 segments per provider at 2026-12-02 rates, worst case €6.51 in total. The bake-off plan's ~€5 (33 segments at the 2026-08-14 rates) is retired. Its matrix stopped existing when #136 shortened the templates.

**Why A1b is a code change in a "no new code" loop.** #136 broke the instrument's coverage without touching the script, because the script reads the shared templates. No gate could see it: the script is not a test, and its dry run printed a plausible matrix. Only reading the segment column of a populated dry run showed it. That is why A1 now runs the populated path, not only the empty one.

## AMENDMENTS

- 2026-12-02 — Risk pass before execution:
  - (1) A1 is now `observed`: the dry run sources the committed `.env.example`, which the hook allows, so no secret is needed; the specs give 37/37.
  - (2) A2 and A3 vendor facts were read and carry their URLs: Twilio LV two-way "No"; BulkGate LV inbound unconfirmed; BudgetSMS states nothing; rates €0.0311 / €0.045 / $0.0801. Q1 is closed on a condition: row 4's `SaktaCab` sender is one-way on Twilio (stated) and BulkGate and BudgetSMS document no reply path, so if neither accepts replies, #272 needs a separate inbound number whatever the verdict.
  - (5) A populated dry run (dummy credentials) showed every probe at 1 segment. #136 (PR #245) had shortened the templates after #240 built the scorecard around 2-segment probes, so rows 7, 10 and 11 had no probe. Added A1b, a forced 2-segment probe, and re-derived the run cost: 39 segments per provider, worst case €6.51; credit raised to ≥ €3 / ≥ $4 per account.
  - (3) D-switch gains a rollback rehearsal, on the box before the pilot and in a local container first. That closes the switch plan's R13.
  - (4) Q2 and Q3 are reclassified as non-blocking, since both D branches are fully specified.
- 2026-12-02 — Implementation (Phase A, report `.claude/reports/sms-provider-verdict-137-report.md` D1–D6), folded into A1b and A3 above:
  - D1: rate constants and the printed provenance line updated with the header.
  - D2: credit floors raised to ≥ €3 / ≥ €4 / ≥ $5; the first draft's floors did not cover a retried round.
  - D3: scorecard rows 5 and 6 renamed to probe labels.
  - D4: Twilio sender note placed under § Result, not row 13.
  - D5: row 15 sourced at implementation.
  - D6: the header names the worst case: total €5.37–€6.09, €6.51 only with LMT at MNC 10 and EUR/USD 1.0; failure probes €0.19; a fourth round €1.65–€1.87, €2.00 worst case (LMT at MNC 10, EUR/USD 1.0).
