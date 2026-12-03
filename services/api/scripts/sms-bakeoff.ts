/**
 * `sms:bakeoff` — drives #137's delivery bake-off and prints the scorecard
 * rows a person holding three handsets pastes into
 * `docs/research/sms-bakeoff-scorecard.md`.
 *
 * #137 asks whether a cheaper EU gateway can replace Twilio behind the
 * `SmsProvider` seam. The price gap is large — BulkGate €0.0311/segment
 * against Twilio's $0.0715, `observed` 2026-08-14 in
 * `docs/research/hosting-sms-cost-research.md` §4.1 — and decides nothing:
 * those are cheapest-route "from" rates, and a cheap LV route that strips the
 * alphanumeric sender, delays, or silently drops is a login outage on the OTP
 * path, not a cost problem. Only delivery observed on real LMT, Tele2 and
 * Bite handsets settles it. This script is the half of that a machine can do:
 * it sends the matrix and records what each provider's API said. The other
 * half is the three trailing table columns, which only a person holding the
 * phone can fill.
 *
 * WHY THE REAL PROVIDERS rather than three `curl`s: one of #137's five
 * criteria is what a failed send looks like on the seam's result type. A
 * script scores whatever error shape the script invents; only the code that
 * would actually ship scores the thing being asked about. So this constructs
 * `TwilioSmsProvider`, `BulkGateSmsProvider` and `BudgetSmsProvider` — the
 * same classes `smsProviderFactory` binds — and the `api result` column on a
 * failure is the thrown `Error.message` VERBATIM.
 *
 * It constructs them DIRECTLY rather than through the factory, deliberately:
 * the factory binds exactly one provider from `SMS_PROVIDER`, and the whole
 * point here is to run all three against one environment. There is no
 * failover between them, here or in the factory — a silent fallback to a
 * second vendor would make the scorecard unreadable.
 *
 * THE OTP BODY IS BYTE-IDENTICAL ACROSS ALL THREE, which is what makes the
 * OTP row attributable to the route rather than to the copy, and it is
 * structural rather than lucky: all three `sendOtp()` implementations
 * delegate to their own `send()` with the same
 * `formatMessage('lv', 'sms.otp_code', { code })` call. It was nearly not
 * true once — BulkGate is the only candidate taking an encoding flag, and a
 * hardcoded `unicode: true` would have sent the deliberately-ASCII OTP as
 * UCS-2 while the other two sent GSM-7. `bulkgate-sms.provider.ts` detects
 * instead; its spec pins it.
 *
 * DRY RUN BY DEFAULT. This spends real money on a real network, so nothing
 * leaves the machine without `--confirm`.
 *
 *   --confirm     actually send. Without it the matrix and its derived spend
 *                 print and the script exits 0 having sent nothing.
 *   --testsms     BUDGETSMS ONLY. Points that one provider's instance at
 *                 `/testsms/` (no credit deducted, no SMS delivered) while
 *                 exercising the same request-building and response-parsing
 *                 code. BulkGate and Twilio have no equivalent and are SKIPPED
 *                 under this flag rather than silently charged.
 *   --round N     labels the round, so three passes across a day stay apart.
 *
 * DERIVED SPEND, and its rates expire. Per provider, across 3 operators:
 * round 1 is OTP (1 segment) + LV `driver_assigned` (1) + LV
 * `driver_assigned_lv_2seg` (2) + RU `driver_assigned` (1) = 5 segments × 3
 * operators = 15; rounds 2 and 3 drop the RU probe, so 4 × 3 = 12 each — 39
 * segments each in 30 sends. At the vendors' LV pages, `vendor docs` read
 * 2026-12-02: BulkGate 39 × €0.0311 = €1.21; BudgetSMS 39 × €0.045 = €1.76,
 * or €2.17 if every LMT send bills as MNC 10 at €0.077 (13 × 0.077 + 26 ×
 * 0.045); Twilio 39 × $0.0801 = $3.12, which is €2.40 at an EUR/USD of 1.3
 * and €3.12 at 1.0 (§4.1's range, chosen to avoid pinning an FX rate).
 * TOTAL €5.37–€6.09 with BudgetSMS at €0.045, and €6.51 in the worst case
 * (LMT at MNC 10 and EUR/USD 1.0), `derived`, assuming exactly those three
 * rounds, those four probes, and those rates. One invalid-`to` failure probe
 * per provider is an allowance ON TOP: free on BudgetSMS by spec V2.7 §2, and
 * `expected` free on the other two but NOT SOURCED, so budget €0.19 worst
 * case (€0.0311 + €0.077 + $0.0801 at FX 1.0). Row 12 re-reads the rates on
 * the run day — this figure is not a quote.
 *
 * NOT A TEST. It does not run under jest and asserts nothing in CI. It is a
 * manual Level 4 instrument, held to `typecheck` and `lint` so it cannot rot,
 * and kept out of `dist/` by `tsconfig.build.json`.
 *
 * RUN CEILING: OUR OWN limiter is not the ceiling — nothing here touches
 * `OTP_MAX_REQUESTS_PER_HOUR`, because no OTP is requested; the script calls
 * `send()` with a fixed illustrative code. The VENDORS' throttles are a
 * separate question and are NOT SOURCED here: round 1 fires 12 sends per
 * vendor back to back — 36 across the three accounts — and a vendor 429
 * mid-round would arrive as an `ERR` row indistinguishable from a delivery
 * failure in row 8. (12 is the number any one vendor's throttle sees.)
 * Otherwise the ceiling is vendor credit. Three full rounds is what the
 * funding above assumes. A fourth costs another €1.65–€1.87, €2.00 worst
 * case (LMT at MNC 10, EUR/USD 1.0), `derived` — 12
 * segments per provider, not 15: a round after the first is OTP (1) + LV
 * `driver_assigned` (1) + LV `driver_assigned_lv_2seg` (2), since the RU probe
 * is `onlyRound: 1`. BulkGate 12 × €0.0311 + BudgetSMS 12 × €0.045 + Twilio
 * 12 × $0.0801 at EUR/USD 1.3–1.0, totalled from unrounded components. Worst
 * case: BudgetSMS 4 × €0.077 + 8 × €0.045 = €0.668 (one LMT segment per probe
 * at MNC 10), so 0.3732 + 0.668 + 0.9612 = €2.00.
 *
 * Run:  pnpm --filter @taxi/api sms:bakeoff [--confirm] [--testsms] [--round N]
 *       (no `--` separator — pnpm 10 forwards it literally as an argument.
 *       BAKEOFF_LMT / BAKEOFF_TELE2 / BAKEOFF_BITE and the credentials come
 *       from the environment, e.g. sourced from the root env file.)
 */
import { Logger } from '@nestjs/common';
import { formatMessage } from '@taxi/shared';
import { z } from 'zod';
import { envSchema, type Env } from '../src/common/config/env.schema';
// Deep imports past the auth slice's `index.ts`, the shape
// `mint-tracked-ride.ts` already uses for `otp.policy` and
// `caching-maps.provider`: the slice's public API deliberately exports only
// `SMS_PROVIDER` and the factory, so that no MODULE can construct a provider
// off auth's back and skip the production boot-refusal. A script outside
// `dist/` is not a module, and widening the app-facing API for it would give
// that guarantee away.
//
// `maskPhone` for the same reason `isGsm7` is imported below: a second copy
// of the mask here would be a second thing to keep in step with
// `logging-standard.md`. The recipients are the operator's own handsets, but
// the standard is the standard. Safe because the E.164 check in `main()` has
// already run — `maskPhone` only hides the country code on a `+`-prefixed
// number.
import { maskPhone } from '../src/features/auth/phone-mask';
import { BudgetSmsProvider } from '../src/features/auth/sms/budgetsms.provider';
// `isGsm7` comes from the provider rather than a second copy of the GSM 03.38
// table: the `encoding` column and the segment estimator below must answer
// the same question BulkGate's `unicode` flag answers, and two tables that
// have to agree are one table that will not.
import {
  BulkGateSmsProvider,
  isGsm7,
} from '../src/features/auth/sms/bulkgate-sms.provider';
import { TwilioSmsProvider } from '../src/features/auth/sms/twilio-sms.provider';

const USAGE = `usage: pnpm --filter @taxi/api sms:bakeoff [--confirm] [--testsms] [--round N]

Sends #137's delivery bake-off matrix and prints scorecard rows.
DRY RUN unless --confirm is given.

Required in the environment (E.164, one handset each):
  BAKEOFF_LMT    e.g. +37120000001
  BAKEOFF_TELE2  e.g. +37125000002
  BAKEOFF_BITE   e.g. +37126000003

Credentials come from the usual groups — TWILIO_*, BULKGATE_*, BUDGETSMS_* —
and a provider whose group is absent is skipped by name, not silently.`;

/**
 * The vendors' LV pricing pages, `vendor docs` read 2026-12-02. BudgetSMS is
 * its €0.045 LMT/Tele2/Bite rate; its second LMT entry (MNC 10, €0.077) is
 * not modelled here. Row 12 re-reads all three on the run day (#137).
 */
const RATES_READ_ON = '2026-12-02';
const RATE_EUR_PER_SEGMENT = { bulkgate: 0.0311, budgetsms: 0.045 } as const;
const RATE_USD_PER_SEGMENT_TWILIO = 0.0801;
/**
 * §4.1's range, used so no FX rate has to be pinned. USD PER EUR — 1 EUR buys
 * 1.3 USD at one end and 1.0 at the other, which is why `costLabel` DIVIDES a
 * dollar figure by it. The fields name the euro cost that comes out, not the
 * rate: the stronger euro (1.3) is the cheaper bill.
 */
const USD_PER_EUR = { cheapest: 1.3, dearest: 1.0 } as const;

/** Illustrative only — nothing here requests a real OTP. */
const OTP_CODE = '482913';

/** A worst-case LV driver name: diacritics in both words. */
const PROBE_PARAMS = {
  driver: 'Ģirts Šķēle',
  plate: 'LV-1234',
  eta: '7',
  link: 'https://sakta.lv/t/abc123',
} as const;

/**
 * PROBE_PARAMS with a Checkout-shaped link (#324's planned pay-link SMS will
 * carry one; this probe is its shape, not a size estimate for it),
 * long enough to force the LV body into UCS-2's two-segment range, 71-134
 * characters (one segment holds 70; concatenated ones hold 67, 2 × 67 = 134).
 * #136 shortened the templates until every other probe fits one segment, so
 * without this the bake-off measures no concatenation, no 2-segment latency
 * and no multi-part BulkGate `part_id` array (scorecard rows 7, 10, 11).
 * `PROBE_PARAMS` itself stays short: that is the production shape.
 */
const PROBE_PARAMS_2SEG = {
  ...PROBE_PARAMS,
  link: 'https://checkout.stripe.com/c/pay/cs_test_a1B2c3D4e5F6g7H8i9J0k',
} as const;

type ProviderKind = 'twilio' | 'bulkgate' | 'budgetsms';
type Operator = 'LMT' | 'Tele2' | 'Bite';

interface Probe {
  /** The `template` column. */
  label: string;
  body: string;
  /** Rounds this probe runs in; `undefined` means every round. */
  onlyRound?: number;
}

interface Row {
  round: number;
  provider: ProviderKind;
  operator: Operator;
  template: string;
  sentAt: string;
  apiResult: string;
  apiSegments: string;
}

/**
 * The providers' own success payloads, captured off the Nest logger.
 *
 * The seam is `Promise<void>` and stays that way (#137 asks to OBSERVE the
 * error shape through the existing contract, not to widen it), so the vendor's
 * message id and its own segment count reach the caller only through the log
 * line. Capturing them here is the `mint-tracked-ride.ts` shape — in-process,
 * the payloads arrive as objects rather than as text to be regexed. The lines
 * still print: this tees, it does not swallow.
 */
function captureProviderLogs(): Record<string, unknown>[] {
  const captured: Record<string, unknown>[] = [];
  // Separating the method from its object is the whole point — `patched`
  // re-attaches `this` with `.call` below.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const original = Logger.prototype.log;
  Logger.prototype.log = function patched(
    this: Logger,
    message: unknown,
    ...rest: unknown[]
  ) {
    if (message !== null && typeof message === 'object') {
      captured.push(message as Record<string, unknown>);
    }
    return (original as (...a: unknown[]) => void).call(this, message, ...rest);
  } as typeof Logger.prototype.log;
  return captured;
}

function main(): Promise<void> {
  // ARGV AND RECIPIENTS FIRST, env second. The other order makes a bare
  // invocation throw a ZodError about DATABASE_URL instead of printing this
  // usage — nothing dotenv-loads for a plain script.
  const argv = process.argv.slice(2);
  const confirm = argv.includes('--confirm');
  const testsms = argv.includes('--testsms');
  const roundArg = argv[argv.indexOf('--round') + 1];
  const round = argv.includes('--round') ? Number(roundArg) : 1;

  if (!Number.isInteger(round) || round < 1) {
    console.error(`--round takes a positive integer (got ${String(roundArg)})`);
    process.exitCode = 1;
    return Promise.resolve();
  }

  const recipients = {
    LMT: process.env.BAKEOFF_LMT,
    Tele2: process.env.BAKEOFF_TELE2,
    Bite: process.env.BAKEOFF_BITE,
  };
  const missingRecipients = Object.entries(recipients)
    .filter(([, v]) => !v)
    .map(([k]) => `BAKEOFF_${k.toUpperCase()}`);
  if (missingRecipients.length > 0) {
    console.error(`${USAGE}\n\nmissing: ${missingRecipients.join(', ')}`);
    process.exitCode = 1;
    return Promise.resolve();
  }

  // SHAPE, not just presence. The three providers disagree about a recipient
  // typed without the `+`: BudgetSMS strips it anyway and sends, BulkGate
  // passes it through raw, Twilio rejects it — so one mistyped handset
  // produces a scorecard row that is a SCRIPT artefact attributed to a
  // vendor, on a day that cannot be re-run cheaply. Script-local rather than
  // in `envSchema`: the plan's GOTCHA forbids putting run-time handsets in
  // the production schema, and this is the same regex `TWILIO_FROM_NUMBER`
  // uses. It is also what makes `maskPhone` below correct here — that mask
  // only hides the country code when the `+` is present.
  const malformedRecipients = Object.entries(recipients)
    .filter(([, v]) => !/^\+[1-9]\d{6,14}$/.test(v!))
    .map(([k]) => `BAKEOFF_${k.toUpperCase()}`);
  if (malformedRecipients.length > 0) {
    console.error(
      `${USAGE}\n\nnot E.164 (+371… , no spaces or dashes): ${malformedRecipients.join(', ')}`,
    );
    process.exitCode = 1;
    return Promise.resolve();
  }

  // The REAL schema, so credentials are vetted by production's own rules
  // rather than by a looser script-local check.
  let env: Env;
  try {
    env = envSchema.parse(process.env);
  } catch (err) {
    console.error(
      err instanceof z.ZodError
        ? `the environment does not parse — run from a shell that sourced the root env file:\n${err.issues
            .map((i) => `  ${i.path.join('.')}: ${i.message}`)
            .join('\n')}`
        : String(err),
    );
    process.exitCode = 1;
    return Promise.resolve();
  }

  return run({
    env,
    confirm,
    testsms,
    round,
    recipients: recipients as Record<Operator, string>,
  });
}

async function run(opts: {
  env: Env;
  confirm: boolean;
  testsms: boolean;
  round: number;
  recipients: Record<Operator, string>;
}): Promise<void> {
  const { env, confirm, testsms, round, recipients } = opts;

  const probes: Probe[] = [
    // OTP FIRST, in every round. If credit runs out mid-round the criterion
    // that survives is the one on the login path, which is what #137 is
    // protecting. The other probes are the encoding and concatenation tests
    // and can be re-run; a missing OTP result makes the whole round
    // uninformative.
    {
      label: 'otp_code',
      body: formatMessage('lv', 'sms.otp_code', { code: OTP_CODE }),
    },
    {
      label: 'driver_assigned_lv',
      body: formatMessage('lv', 'sms.driver_assigned', PROBE_PARAMS),
    },
    {
      // Every round: row 10 is a median across rounds.
      label: 'driver_assigned_lv_2seg',
      body: formatMessage('lv', 'sms.driver_assigned', PROBE_PARAMS_2SEG),
    },
    {
      // Cyrillic is always UCS-2 (§4.2) and can route differently from
      // Latin-with-diacritics — but that is an encoding question, not a
      // time-of-day one, so one round answers it.
      label: 'driver_assigned_ru',
      body: formatMessage('ru', 'sms.driver_assigned', PROBE_PARAMS),
      onlyRound: 1,
    },
  ].filter((p) => p.onlyRound === undefined || p.onlyRound === round);

  const { available, skipped } = selectProviders(env, testsms);

  printPlan({
    probes,
    available,
    skipped,
    recipients,
    round,
    confirm,
    testsms,
  });

  if (!confirm) {
    console.log(
      '\nDRY RUN — nothing was sent. Add --confirm to send this matrix.',
    );
    return;
  }
  if (available.length === 0) {
    console.error(
      '\nnothing to send: no provider is both funded and eligible.',
    );
    process.exitCode = 1;
    return;
  }

  const captured = captureProviderLogs();
  const rows: Row[] = [];
  for (const { kind, provider } of available) {
    for (const probe of probes) {
      for (const operator of ['LMT', 'Tele2', 'Bite'] as const) {
        rows.push(
          await sendOne({
            round,
            kind,
            provider,
            operator,
            phone: recipients[operator],
            probe,
            captured,
          }),
        );
      }
    }
  }

  printRows(rows);
}

async function sendOne(args: {
  round: number;
  kind: ProviderKind;
  provider: { send(phone: string, body: string): Promise<void> };
  operator: Operator;
  phone: string;
  probe: Probe;
  captured: Record<string, unknown>[];
}): Promise<Row> {
  const { round, kind, provider, operator, phone, probe, captured } = args;
  const mark = captured.length;
  // To the second: time-to-inbox is this against the handset's own SMS
  // timestamp, both on network time, and differences under 5 s are clock
  // noise rather than latency.
  const sentAt = new Date().toISOString().slice(11, 19);
  try {
    await provider.send(phone, probe.body);
    // THE VENDOR'S OWN NUMBERS, not this script's estimate. `api segments` is
    // what the API reported — the column exists to settle BulkGate's
    // `expected` `part_id` counting rule, which an estimate cannot do. A
    // `~`-prefixed value means nothing was captured and the estimate is
    // standing in, visibly.
    const sent = captured
      .slice(mark)
      .find(
        (p) => typeof p.event === 'string' && p.event.startsWith('auth.sms.'),
      );
    // `smsId` on the two new providers, `sid` on Twilio.
    const rawId = sent?.smsId ?? sent?.sid;
    const vendorId =
      typeof rawId === 'string' || typeof rawId === 'number'
        ? String(rawId)
        : undefined;
    return {
      round,
      provider: kind,
      operator,
      template: probe.label,
      sentAt,
      apiResult: vendorId === undefined ? 'ok' : `ok ${vendorId}`,
      apiSegments:
        typeof sent?.segments === 'number'
          ? String(sent.segments)
          : `~${segmentsFor(probe.body)}`,
    };
  } catch (err) {
    // The thrown `Error.message` VERBATIM — this is criterion 5's evidence,
    // observed through the real seam contract rather than described. The
    // providers compose these locally and leak neither phone nor body.
    return {
      round,
      provider: kind,
      operator,
      template: probe.label,
      sentAt,
      apiResult: `ERR ${err instanceof Error ? err.message : String(err)}`,
      apiSegments: '—',
    };
  }
}

function selectProviders(
  env: Env,
  testsms: boolean,
): {
  available: {
    kind: ProviderKind;
    provider: { send(phone: string, body: string): Promise<void> };
  }[];
  skipped: string[];
} {
  const available: {
    kind: ProviderKind;
    provider: { send(phone: string, body: string): Promise<void> };
  }[] = [];
  const skipped: string[] = [];

  if (
    env.BUDGETSMS_USERNAME &&
    env.BUDGETSMS_USERID &&
    env.BUDGETSMS_HANDLE &&
    env.BUDGETSMS_FROM
  ) {
    available.push({
      kind: 'budgetsms',
      provider: new BudgetSmsProvider({
        username: env.BUDGETSMS_USERNAME,
        userid: env.BUDGETSMS_USERID,
        handle: env.BUDGETSMS_HANDLE,
        from: env.BUDGETSMS_FROM,
        // The free pre-flight is a SCRIPT concern: same provider class, same
        // request building, same response parsing, different endpoint.
        ...(testsms ? { baseUrl: 'https://api.budgetsms.net/testsms/' } : {}),
      }),
    });
  } else {
    skipped.push('budgetsms (BUDGETSMS_* not set)');
  }

  if (testsms) {
    // Say so rather than implying the pre-flight covered all three.
    skipped.push('bulkgate (--testsms has no BulkGate equivalent)');
    skipped.push('twilio (--testsms has no Twilio equivalent)');
    return { available, skipped };
  }

  if (
    env.BULKGATE_APPLICATION_ID &&
    env.BULKGATE_APPLICATION_TOKEN &&
    env.BULKGATE_SENDER_ID_VALUE
  ) {
    available.push({
      kind: 'bulkgate',
      provider: new BulkGateSmsProvider({
        applicationId: env.BULKGATE_APPLICATION_ID,
        applicationToken: env.BULKGATE_APPLICATION_TOKEN,
        senderIdValue: env.BULKGATE_SENDER_ID_VALUE,
      }),
    });
  } else {
    skipped.push('bulkgate (BULKGATE_* not set)');
  }

  if (
    env.TWILIO_ACCOUNT_SID &&
    env.TWILIO_AUTH_TOKEN &&
    env.TWILIO_FROM_NUMBER
  ) {
    available.push({
      kind: 'twilio',
      provider: new TwilioSmsProvider({
        accountSid: env.TWILIO_ACCOUNT_SID,
        authToken: env.TWILIO_AUTH_TOKEN,
        from: env.TWILIO_FROM_NUMBER,
      }),
    });
  } else {
    skipped.push('twilio (TWILIO_* not set)');
  }

  return { available, skipped };
}

function printPlan(args: {
  probes: Probe[];
  available: { kind: ProviderKind }[];
  skipped: string[];
  recipients: Record<Operator, string>;
  round: number;
  confirm: boolean;
  testsms: boolean;
}): void {
  const { probes, available, skipped, recipients, round, confirm, testsms } =
    args;

  console.log(`# SMS bake-off (#137) — round ${round}`);
  console.log(
    `mode: ${confirm ? 'SEND' : 'dry run'}${testsms ? ' · --testsms (BudgetSMS only, no credit, no delivery)' : ''}`,
  );
  console.log(
    `handsets: ${(Object.keys(recipients) as Operator[])
      .map((o) => `${o} ${maskPhone(recipients[o])}`)
      .join(' · ')}`,
  );
  console.log(
    `providers: ${available.map((p) => p.kind).join(', ') || 'none'}`,
  );
  for (const s of skipped) console.log(`  skipped: ${s}`);

  console.log('\n## Matrix');
  console.log('| provider | template | encoding | segments | operators |');
  console.log('|---|---|---|---|---|');
  let totalSegments = 0;
  for (const { kind } of available) {
    for (const probe of probes) {
      const segments = segmentsFor(probe.body);
      totalSegments += segments * 3;
      console.log(
        `| ${kind} | ${probe.label} | ${isGsm7(probe.body) ? 'GSM-7' : 'UCS-2'} | ${segments} | LMT, Tele2, Bite |`,
      );
    }
  }

  console.log(`\n## Spend, this invocation (derived)`);
  console.log(
    `${totalSegments} segments total. Rates are the vendors' LV pages, \`vendor docs ${RATES_READ_ON}\` — row 12 re-reads them on the run day, so this is not a quote.`,
  );
  for (const { kind } of available) {
    const segments = probes.reduce((n, p) => n + segmentsFor(p.body) * 3, 0);
    console.log(
      `  ${kind}: ${segments} segments = ${costLabel(kind, segments)}`,
    );
  }
  if (testsms) {
    console.log(
      '  (--testsms: BudgetSMS deducts no credit, so the figure above is what it WOULD cost.)',
    );
  }
}

function printRows(rows: Row[]): void {
  console.log('\n## Rows — paste into docs/research/sms-bakeoff-scorecard.md');
  console.log(
    '| round | provider | operator | template | sent at (UTC) | api result | api segments | received at | sender shown | body intact |',
  );
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    console.log(
      `| ${r.round} | ${r.provider} | ${r.operator} | ${r.template} | ${r.sentAt} | ${r.apiResult} | ${r.apiSegments} | | | |`,
    );
  }
  console.log(
    "\nThe three trailing columns are the handset's half — fill them within ~10 minutes, while it is still obvious which message was which.",
  );
}

function costLabel(kind: ProviderKind, segments: number): string {
  if (kind === 'twilio') {
    const usd = segments * RATE_USD_PER_SEGMENT_TWILIO;
    const cheapest = usd / USD_PER_EUR.cheapest;
    const dearest = usd / USD_PER_EUR.dearest;
    return `$${usd.toFixed(2)} = €${cheapest.toFixed(2)}–€${dearest.toFixed(2)} (EUR/USD 1.3–1.0)`;
  }
  return `€${(segments * RATE_EUR_PER_SEGMENT[kind]).toFixed(2)}`;
}

/**
 * `derived`, and an ESTIMATE. It feeds the DRY RUN's matrix and spend, where
 * nothing has been sent and no vendor count exists yet; in the rows table the
 * vendors' own counts supersede it, and a `~` prefix marks the rare row where
 * no log line was captured and this stood in.
 *
 * GSM-7 bills 160 chars single / 153 concatenated; UCS-2 bills 70 / 67. The
 * extension-table characters (`^{}\[~]|€`) bill as TWO under GSM-7 and this
 * does not weight them: the only template containing one is the LV
 * `driver_assigned` (`~`), and its diacritics already force UCS-2, where the
 * weighting does not apply. `.length` is UTF-16 units, which is exactly what
 * UCS-2 counts.
 */
function segmentsFor(body: string): number {
  const [single, concatenated] = isGsm7(body) ? [160, 153] : [70, 67];
  return body.length <= single ? 1 : Math.ceil(body.length / concatenated);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
