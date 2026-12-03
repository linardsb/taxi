# SMS provider bake-off — scorecard (#137)

**Run date:** — · **Run by:** — · **Rates re-observed on:** — · **Twilio account tier:** trial / paid

Cells marked `observed` are **blank until the run**. A cell filled from a vendor's own page is
labelled `vendor docs` and is **not** evidence of delivery: #137 asks for handset results, "not
vendor claims", and blurring the two is the thing it forbids.

## Result

### Decisive rows — these settle the switch

| # | Criterion | Provenance | Twilio | BulkGate | BudgetSMS |
|---|---|---|---|---|---|
| 1 | Delivered to **LMT** (`n/3` rounds) | observed | | | |
| 2 | Delivered to **Tele2** (`n/3`) | observed | | | |
| 3 | Delivered to **Bite** (`n/3`) | observed | | | |
| 4 | Sender reads `SaktaCab` — LMT / Tele2 / Bite | observed | | | |
| 5 | LV diacritics intact (`driver_assigned_lv`, `driver_assigned_lv_2seg`) | observed | | | |
| 6 | RU Cyrillic intact (`driver_assigned_ru`, round 1) | observed | | | |
| 7 | 2-segment message (`driver_assigned_lv_2seg`) arrives as **one** message | observed | | | |
| 8 | Failed send — the thrown `Error.message`, verbatim | observed | | | |

### Informational rows — context, never the deciding vote

| # | Criterion | Provenance | Twilio | BulkGate | BudgetSMS |
|---|---|---|---|---|---|
| 9 | Median time to inbox, OTP (±5 s — two clocks) | observed | | | |
| 10 | Median time to inbox, 2-segment probe (`driver_assigned_lv_2seg`) | observed | | | |
| 11 | Segment count the API reported for row 7 (`driver_assigned_lv_2seg`) | observed | | | |
| 12 | Rate per segment, re-observed today | observed | | | |
| 13 | Delivery receipts available | vendor docs | status callbacks | advanced API | `/pullDlr/` |
| 14 | EU processor | vendor docs | US by default | CZ | NL |
| 15 | Support in EU hours | vendor docs | 24/7 only on a paid support plan; the free Developer plan is web support, "Estimated 3 business days", no guaranteed response time ([support-plans](https://www.twilio.com/en-us/support-plans), read 2026-12-02) | Free, by portal form; hours not stated ([helpdesk/support](https://www.bulkgate.com/en/helpdesk/general-information/support/), read 2026-12-02) | Hours and channels not stated ([budgetsms.net](https://www.budgetsms.net/), read 2026-12-02; `/contact/` returned 404) |
| 16 | Credentials + body travel in the URL | code | no (POST form) | no (POST JSON) | **yes — GET only** |
| 17 | Rider can reply: an LV-reachable inbound number, and a reply to the `SaktaCab` sender | vendor docs | Inbound: **no**. Latvia guidelines: "Two-way SMS supported: No"; LV pricing lists only "International Numbers … Starting at $1.15/mo", inbound column blank. Reply to `SaktaCab`: no, alphanumeric "Can only be used to send SMS" ([guidelines/lv/sms](https://www.twilio.com/en-us/guidelines/lv/sms), [sms/pricing/lv](https://www.twilio.com/en-us/sms/pricing/lv), read 2026-12-02) | Inbound: **unconfirmed** for LV. "Own number" is replyable, but the reply "arrives on your phone rather than in the Inbox"; the Inbox takes replies for system-number senders "that support two-way SMS in the destination country", and the LV price list shows a "Two-way" entry with no flags. Reply to `SaktaCab`: not stated ([sender-type](https://www.bulkgate.com/en/helpdesk/sms/sender-type/), [inbox](https://www.bulkgate.com/en/helpdesk/reporting/inbox/), [pricing/sms/lv](https://www.bulkgate.com/en/pricing/sms/lv/), read 2026-12-02) | Inbound: not stated; the site and HTTP API cover outbound only. Reply to `SaktaCab`: not stated ([budgetsms.net](https://www.budgetsms.net/), [pricing lv](https://www.budgetsms.net/sms-gateway-pricing/lv/latvia/), read 2026-12-02) |

**Row 17 informs and does not vote.** #272 (Jev reply sorting) is "Blocked on inbound SMS (provider
choice in #137)". Row 4 requires the `SaktaCab` alphanumeric sender. That sender is one-way on
Twilio (stated). BulkGate and BudgetSMS document no reply path for a text sender; their pages are
silent, which is not the same as stating one-way. **If** neither of them accepts replies to
`SaktaCab`, rows 4 and 17 cannot both be met by one sender, and whichever vendor wins here, #272
needs a separate LV-reachable inbound number, chosen independently of this verdict. Twilio has none
in LV. Two questions go to BulkGate support: does its LV system number take inbound, and can a
rider reply to an alphanumeric `SaktaCab` sender. BudgetSMS states nothing on either.

**Pre-run rates, read 2026-12-02** (`vendor docs`, per segment to Latvia, excluding VAT). Row 12
stays blank: it is re-read on the run day (Step 9), and a pre-run reading is not a run-day figure.

- **BulkGate €0.0311**, every LV operator and sender type ([pricing/sms/lv](https://www.bulkgate.com/en/pricing/sms/lv/)). Unchanged from §4.1's 2026-08-14 figure.
- **BudgetSMS €0.045** to LMT, Tele2 and Bite, plus a second LMT entry (MNC 10) at **€0.077** ([pricing lv](https://www.budgetsms.net/sms-gateway-pricing/lv/latvia/), "Prices last updated: 2026-11-18"). The same page states "Alphanumeric sender ID: Yes", "Sender ID registration: Not required".
- **Twilio $0.0801**, alphanumeric and international numbers, "Pricing current as of November 2026" ([sms/pricing/lv](https://www.twilio.com/en-us/sms/pricing/lv)). Up from §4.1's $0.0715: `derived` (0.0801 − 0.0715) / 0.0715 = +12.0%.

BudgetSMS is dearer than BulkGate on every LV operator (`derived`: €0.045 / €0.0311 = 1.45×, at
these rates). Under the Verdict's tiebreak, BudgetSMS can win only if BulkGate does not qualify under
the Verdict (rows 1–8, row 16 aside), at these rates.

**Twilio's sender on a paid account.** Twilio's LV guidelines give alphanumeric pre-registration as
"Not Required" and the dynamic sender as preserved, "Yes" ([guidelines/lv/sms](https://www.twilio.com/en-us/guidelines/lv/sms),
read 2026-12-02). So a **paid** Twilio account can send as `SaktaCab` with no LV registration step.
That is the premise of the Verdict's second trial form.

**Row 11 settles an open `expected`.** The implementation counts BulkGate segments from `part_id`
entries matching `/_\d+$/`, because the vendor's documented example returns *three* ids for a
two-part message. Record the raw `part_id` array here, not only the count. The pasted rows carry only
the count (`api segments`), and an array with no `_N`-suffixed id is counted as `1`; copy the array from
the `partId` field of the `auth.sms.bulkgate_sent` log line the script prints.

**Rows 1–3 are not a delivery rate.** Three observations catch a **broken** route, not a **flaky**
one — they cannot separate 99% from 90%. Write `3/3`; never write "100%".

**Row 9–10 precision.** Time-to-inbox is `sent at` (script stdout) → the handset's own SMS
timestamp. Both devices on network time, recorded to the second. **Differences under 5 s are clock
noise, not latency** — do not report a figure finer than that.

## Prerequisites

A day booked without all of these produces a partial scorecard.

- [ ] Three LV SIMs — **LMT**, **Tele2**, **Bite** — each in a phone whose SMS app shows per-message timestamps.
- [ ] **Accounts the production deploy is not using**, or a deploy bound to Twilio for the duration. Sharing them means a mid-run `low_credit` fails **real riders' OTPs**, and `auth.service.ts:194` releases the resend cooldown, so they retry straight into the same empty balance.
- [ ] Funded **BulkGate** account, application id + token minted. **No free dry-run exists** — the first proof these credentials work costs a segment.
- [ ] Funded **BudgetSMS** account — username, userid, handle. This one *does* have a free pre-flight: `/testsms/`.
- [ ] Twilio tier decided. On a trial, recipients must be console-verified and the sender is the trial number — see the Verdict rule.
- [ ] `BAKEOFF_LMT`, `BAKEOFF_TELE2`, `BAKEOFF_BITE` set to the three handsets in E.164.
- [ ] **≥ €3 on BulkGate, ≥ €4 on BudgetSMS, ≥ $5 on Twilio**, so a retried round does not strand the run. `derived` at the 2026-12-02 rates above, per provider: 39 segments for three rounds (15 + 12 + 12), one failure probe, and one retried round 1 (15 segments, the dearest round). BulkGate 55 × €0.0311 = €1.71. BudgetSMS, worst case with every LMT send at €0.077: 19 × 0.077 + 36 × 0.045 = €3.08. Twilio 55 × $0.0801 = $4.41. The run alone is €5.37–€6.09 in total, €6.51 worst case (LMT at MNC 10, EUR/USD 1.0); the arithmetic is in `services/api/scripts/sms-bakeoff.ts`'s header.

## Steps

Ordered so that a credential fault is found before it wastes a round. Fill the handset columns
within ~10 minutes of each round, while it is still obvious which message was which.

| # | Do | Signal appears in | Expect |
|---|---|---|---|
| 1 | `pnpm --filter @taxi/api sms:bakeoff` with no flags | stdout | The full matrix and its derived spend, **nothing sent**. This is what proves the dry-run default defaults |
| 2 | `--testsms` (BudgetSMS only) | stdout | A success row per handset, no credit deducted, no SMS. **The reply shape is not sourced** — `/sendsms/` answers `OK <id> <price> <parts>`, and the provider accepts a bare `OK` too, so either passes. Record what `/testsms/` actually replied; that is the only way this line stops being an assumption |
| 3 | **One** BulkGate probe send to a single handset | stdout + that handset | `accepted` and a message arrives. BulkGate has no free dry-run, so this costs a segment and is the cheapest possible credential proof |
| 4 | Confirm Twilio tier; on a trial, verify the three numbers in the console | Twilio console | All three verified, or the run cannot reach them at all |
| 5 | **Round 1**, morning: `--confirm --round 1` | stdout + three handsets | Rows pasted into the table below; handset columns filled |
| 6 | **Round 2**, midday: `--confirm --round 2` | same | same |
| 7 | **Round 3**, evening: `--confirm --round 3` | same | same |
| 8 | One failure probe per provider — an invalid `to` | stdout | The thrown `Error.message` verbatim → row 8. **BudgetSMS documents no charge** on an `ERR` response (spec V2.7 §2: "no credit is deducted"), so `ERR 2010`/`2011` is free. BulkGate (400 `invalid_phone_number`) and Twilio (400 `21211`) reject at validation and are `expected` not to charge — **not sourced**, so budget for three segments rather than assuming zero |
| 9 | Re-open the three pricing pages | browser | Row 12, with today's date. §4.1's rates are `observed 2026-08-14` and #137 says they move |

**Probe order inside every round: OTP first.** If credit runs out mid-round, the criterion that
survives is the one on the login path — which is what #137 is protecting. The other probes are the
encoding and concatenation tests and can be re-run; a missing OTP result makes the whole round
uninformative. Since #136 shortened the templates, `otp_code`, `driver_assigned_lv` and
`driver_assigned_ru` are each 1 segment; the 2-segment probe is `driver_assigned_lv_2seg`, sent in
every round.

### Raw run log

Paste the script's rows here, unedited.

| round | provider | operator | template | sent at (UTC) | api result | api segments | received at | sender shown | body intact |
|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | |

## Verdict

**Switch to a candidate only if it matches Twilio on rows 1–7 and row 8 is legible.** Specifically:

- Any **0/3** on rows 1–3 disqualifies that provider outright.
- **Sender stripped** on any operator (row 4) disqualifies. An OTP from an unknown number is a trust
  cost and a support cost, not a cosmetic one.
- **Mangled text** (rows 5–6) disqualifies. Transliteration was ruled out in §4.2 and is not a remedy.
- A **split** 2-segment message (row 7) does not disqualify on its own — record it and decide.
- **Price (row 12) is the tiebreaker, never the criterion** (§4.1). It breaks a tie between
  qualifying candidates; it never promotes a failing one.
- **Row 16 votes, despite sitting in the informational table.** BudgetSMS is GET-only, so every OTP
  — which *is* the sign-in credential — and the `handle` API secret travel in the URL, where they
  land in the vendor's access logs and at every hop that terminates TLS. Rows 1–7 cannot see this,
  so a BudgetSMS that goes 3/3, keeps `SaktaCab` and wins on price would otherwise be prescribed a
  switch with the risk never entering the decision. **Before writing "Switch to BudgetSMS", record
  one of:** (a) *disqualified on row 16*; or (b) *accepted, with the compensating control named* —
  a shortened OTP TTL, or BudgetSMS bound for notification SMS only and never for the OTP path.
  Leaving this blank is not a third option. `budgetsms.provider.ts` scored the risk; this is where
  it gets a vote.

**On a trial Twilio account, the verdict has exactly two legal forms.** A trial cannot use an
alphanumeric sender and cannot reach unverified riders, so "keep Twilio" is not a validated outcome:

1. **"Switch to X"** — X qualified on rows 1–7. Twilio's unscorable sender cell does not block this:
   the question was whether the *candidate* preserves `SaktaCab`, and the candidate's own cells
   answered it.
2. **"No candidate qualified; Twilio must still be re-validated on a paid account before pilot."**

**This scorecard does not close #137 by itself.** #137 closes when the grid is filled and either the
switch has shipped or the reason not to is recorded here.
