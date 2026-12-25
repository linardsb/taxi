import { ConsoleLogger, Logger, type LoggerService } from '@nestjs/common';
import { driverLicenceVersions, drivers } from '@taxi/db';
import { authSessionSchema, carrierSchema } from '@taxi/shared';
import { asc, eq } from 'drizzle-orm';
import {
  createCipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { inspect } from 'node:util';
import request from 'supertest';
import {
  licenceDriver,
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../../test/harness';
import { APP_ENV, type Env } from '../../../common/config/env.schema';
import { AuthTokenService } from '../../auth';

/** `+371370` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371370', n);

/** The only full-length person codes any case sends, so one search of the log covers them all. */
const A = '010190-12345';
const B = '020290-54321';
/** Both codes, with and without the hyphen: what must never be found in clear. */
const CLEAR = [A, B].flatMap((code) => [code, code.replace('-', '')]);

const entry = (registerNumber = 'T-1') => ({
  registerNumber,
  documentRef: 'licence-0001.pdf',
});

const UNREADABLE = 'driver.licence.person_code_unreadable';

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

/** The raw body, never schema-parsed: zod would strip a leaked field before the assertion saw it. */
const licenceOf = (res: request.Response) =>
  (res.body as { licence: unknown }).licence;

const digest8 = (key: Buffer) =>
  createHash('sha256').update(key).digest('hex').slice(0, 8);

/** The stored format, `v1.<keyId>.<iv>.<ciphertext>.<tag>`, written from the contract and not with the api's cipher. */
function seal(keyHex: string, text: string): string {
  const key = Buffer.from(keyHex, 'hex');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [
    'v1',
    digest8(key),
    ...[iv, body, cipher.getAuthTag()].map((b) => b.toString('base64url')),
  ].join('.');
}

describe('driver licence data (#319, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let adminAuth: string;

  /** Everything the api logged since boot, rendered in full as it was logged. */
  const logs: { level: string; args: unknown[]; text: string }[] = [];
  const logTextSince = (mark: number) =>
    logs
      .slice(mark)
      .map((l) => l.text)
      .join('\n');
  const eventsSince = (mark: number, level: string) =>
    logs
      .slice(mark)
      .filter((l) => l.level === level)
      .map((l) => (l.args[0] as { event?: string } | undefined)?.event);

  // Every case's own log lines are searched for the clear codes, whatever
  // order the cases run in: from where the previous search stopped, so no
  // line between two cases goes unsearched.
  let scanned = 0;
  afterEach(() => {
    const text = logTextSince(scanned);
    scanned = logs.length;
    expect(
      CLEAR.filter((code) => text.includes(code)).map(
        (code) => `logs: ${code}`,
      ),
    ).toEqual([]);
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    // The testing logger drops log, warn and debug, which would make every
    // "not in the logs" assertion below pass on nothing.
    const capture =
      (level: string) =>
      (...args: unknown[]) => {
        const text = args
          .map((a) =>
            inspect(a, {
              depth: null,
              maxStringLength: null,
              maxArrayLength: null,
            }),
          )
          .join(' ');
        logs.push({ level, args, text });
      };
    const capturing: LoggerService = {
      log: capture('log'),
      error: capture('error'),
      warn: capture('warn'),
      debug: capture('debug'),
      verbose: capture('verbose'),
      fatal: capture('fatal'),
    };
    ctx.app.useLogger(capturing);

    http = request(ctx.app.getHttpServer());
    const admin = await insertUser(ctx.db, { phone: p(1), role: 'admin' });
    const { accessToken } = await ctx.app
      .get(AuthTokenService)
      .issue({ id: admin.id, role: 'admin' });
    adminAuth = `Bearer ${accessToken}`;
  });

  afterAll(async () => {
    await ctx.app.close();
    // The override is global to the worker, not to this app.
    Logger.overrideLogger(new ConsoleLogger());
  });

  /**
   * An approved driver with one car and no licence data: these cases count
   * history rows from an empty start, so the harness's `approveDriver`, which
   * licenses the driver (#319), is not used. The approval-only upsert it ends
   * with, inline.
   */
  async function driver(n: number) {
    const phone = p(n);
    await http
      .post('/auth/otp/request')
      .send({ phone, role: 'driver' })
      .expect(200);
    const verified = await http
      .post('/auth/otp/verify')
      .send({ phone, code: ctx.sms.lastCodeFor(phone)! })
      .expect(200);
    const session = authSessionSchema.parse(verified.body);
    const id = session.user.id;
    const auth = `Bearer ${session.accessToken}`;
    await http
      .post('/drivers/me/vehicles')
      .set('authorization', auth)
      .send({
        plate: `DL${String(n).padStart(4, '0')}`,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        passengerSeats: 4,
      })
      .expect(201);
    await ctx.db
      .insert(drivers)
      .values({ userId: id, approvalStatus: 'approved' })
      .onConflictDoUpdate({
        target: drivers.userId,
        set: { approvalStatus: 'approved' },
      });

    const columns = async () =>
      (
        await ctx.db
          .select({
            registerNumber: drivers.taxiRegisterNumber,
            personCode: drivers.personCodeEncrypted,
            verifiedBy: drivers.licenceVerifiedBy,
            documentRef: drivers.licenceDocumentRef,
          })
          .from(drivers)
          .where(eq(drivers.userId, id))
      )[0]!;
    return {
      id,
      columns,
      stored: async () => (await columns()).personCode!,
      set: (values: Partial<typeof drivers.$inferInsert>) =>
        ctx.db.update(drivers).set(values).where(eq(drivers.userId, id)),
      /** The `previous` jsonb of every version row, oldest first. */
      versions: async () =>
        (
          await ctx.db
            .select({ previous: driverLicenceVersions.previous })
            .from(driverLicenceVersions)
            .where(eq(driverLicenceVersions.driverId, id))
            .orderBy(asc(driverLicenceVersions.seq))
        ).map((r) => r.previous as Record<string, unknown>),
      me: () => http.get('/drivers/me').set('authorization', auth).expect(200),
      patchMe: (body: object) =>
        http.patch('/drivers/me').set('authorization', auth).send(body),
      setStatus: (status: 'online' | 'offline') =>
        http
          .put('/drivers/me/status')
          .set('authorization', auth)
          .send({ status })
          .expect(200),
      adminPatch: (body: object) =>
        http
          .patch(`/admin/drivers/${id}`)
          .set('authorization', adminAuth)
          .send(body),
    };
  }

  /** A driver whose licence and person code A an admin has recorded. */
  async function licensedDriver(n: number) {
    const d = await driver(n);
    await d.adminPatch({ licence: { ...entry(), personCode: A } }).expect(200);
    return d;
  }

  const createCarrier = async () => {
    const res = await http
      .post('/admin/carriers')
      .set('authorization', adminAuth)
      .send({
        legalName: 'SIA Pārvadātājs',
        // Carriers can never be deleted, so the number must be new to the run.
        registerNumber: randomUUID().replace(/-/g, '').slice(0, 11),
        vatStatus: 'registered',
        licence: {
          number: 'ATD-0001',
          expiresOn: '2099-12-31',
          documentRef: 'scan-0001.pdf',
        },
      })
      .expect(201);
    return carrierSchema.parse(res.body).id;
  };

  it('an admin records the licence; the driver reads back both values, the admin only that a code is stored (expected)', async () => {
    const d = await driver(10);

    const res = await d
      .adminPatch({
        licence: { ...entry(), personCode: A, verifiedBy: 'atd_lookup' },
      })
      .expect(200);

    expect(licenceOf(res)).toEqual({
      ...entry(),
      verifiedBy: 'admin_document_check',
      hasPersonCode: true,
    });
    expect(licenceOf(await d.me())).toEqual({
      registerNumber: 'T-1',
      personCode: A,
    });
    const stored = await d.stored();
    expect(stored).toMatch(/^v1\./);
    for (const code of CLEAR) expect(stored).not.toContain(code);
  });

  it('correcting the register number, the person code or the document writes one version row each, the code still encrypted (expected)', async () => {
    const d = await licensedDriver(11);
    const stored = await d.stored();

    await d.adminPatch({ licence: entry('T-2') }).expect(200);

    // The whole row: these five columns and nothing else of the driver's.
    expect(await d.versions()).toEqual([
      {
        carrier_id: null,
        taxi_register_number: 'T-1',
        person_code_encrypted: stored,
        licence_verified_by: 'admin_document_check',
        licence_document_ref: entry().documentRef,
      },
    ]);
    expect(stored).not.toContain(A);
    expect(licenceOf(await d.me())).toEqual({
      registerNumber: 'T-2',
      personCode: A,
    });

    // One PATCH per column: the trigger names each by hand, and a change of
    // two at once would hide a column it had stopped watching.
    await d
      .adminPatch({ licence: { ...entry('T-2'), personCode: B } })
      .expect(200);
    const second = await d.versions();
    expect(second).toHaveLength(2);
    expect(second[1]).toHaveProperty('person_code_encrypted', stored);
    const corrected = await d.stored();
    for (const code of CLEAR) expect(corrected).not.toContain(code);

    await d
      .adminPatch({
        licence: { ...entry('T-2'), documentRef: 'licence-0002.pdf' },
      })
      .expect(200);
    const third = await d.versions();
    expect(third).toHaveLength(3);
    expect(third[2]).toHaveProperty(
      'licence_document_ref',
      entry().documentRef,
    );
  });

  it('a shift, a ride, the balance, the push token and the same licence saved again write no history (edge)', async () => {
    // `licensedDriver`, plus what going online needs since #319: an active
    // carrier in the same first write (no history), and a card on the car.
    const d = await driver(12);
    const carrier = await createCarrier();
    await http
      .put(`/admin/carriers/${carrier}/approval`)
      .set('authorization', adminAuth)
      .send({ decision: 'approve', reasonCode: 'approve_checks_passed' })
      .expect(200);
    await d
      .adminPatch({
        carrierId: carrier,
        licence: { ...entry(), personCode: A },
      })
      .expect(200);
    await licenceDriver(ctx.db, d.id);
    await d.adminPatch({ licence: entry('T-2') }).expect(200);
    expect(await d.versions()).toHaveLength(1);

    await d.setStatus('online');
    await d.set({ status: 'on_ride' });
    await d.set({ status: 'online' });
    await d.setStatus('offline');
    await d.set({ balanceCents: 500 });
    await d.set({ pushToken: 'ExponentPushToken[licence000000000000000]' });
    await d
      .adminPatch({ licence: { ...entry('T-2'), personCode: A } })
      .expect(200);

    expect(await d.versions()).toHaveLength(1);
  });

  it('the same person code for two drivers is stored as two different values (edge)', async () => {
    const [first, second] = [
      await licensedDriver(13),
      await licensedDriver(14),
    ];

    expect(await first.stored()).not.toBe(await second.stored());
  });

  describe('a stored person code the key cannot read', () => {
    const ownKey = () => ctx.app.get<Env>(APP_ENV).PERSONAL_DATA_KEY;

    it.each([
      ['written with another key', 20, () => seal('cd'.repeat(32), A)],
      [
        "under this key's id with one ciphertext character altered",
        21,
        () => {
          const parts = seal(ownKey(), A).split('.');
          // The first character: a final base64url one can carry unused bits.
          const body = parts[3]!;
          parts[3] = (body.startsWith('A') ? 'B' : 'A') + body.slice(1);
          return parts.join('.');
        },
      ],
      ['not in the stored format', 22, () => 'not-a-stored-value'],
    ])(
      '%s reads as null and logs an error, and can be entered again (failure)',
      async (_label, n, unreadable) => {
        const d = await licensedDriver(n);
        // Proves seal() writes what the api reads, so the null below is about
        // the damage and not about this file's helper.
        await d.set({ personCodeEncrypted: seal(ownKey(), A) });
        expect(licenceOf(await d.me())).toHaveProperty('personCode', A);

        const damaged = unreadable();
        await d.set({ personCodeEncrypted: damaged });
        const mark = logs.length;
        expect(licenceOf(await d.me())).toEqual({
          registerNumber: 'T-1',
          personCode: null,
        });
        expect(eventsSince(mark, 'error')).toContain(UNREADABLE);
        expect(logTextSince(mark)).not.toContain(damaged);

        await d
          .adminPatch({ licence: { ...entry(), personCode: A } })
          .expect(200);
        expect(licenceOf(await d.me())).toHaveProperty('personCode', A);
      },
    );
  });

  it('a first carrier and licence write no history; a carrier move and a clear write one row each (expected + edge)', async () => {
    const [x, y] = [await createCarrier(), await createCarrier()];
    const d = await driver(30);

    await d
      .adminPatch({ carrierId: x, licence: { ...entry(), personCode: A } })
      .expect(200);
    expect(await d.versions()).toEqual([]);

    await d.adminPatch({ carrierId: y }).expect(200);
    expect((await d.versions()).map((v) => v.carrier_id)).toEqual([x]);

    const cleared = await d.adminPatch({ licence: null }).expect(200);
    expect((await d.versions()).map((v) => v.carrier_id)).toEqual([x, y]);
    expect(licenceOf(cleared)).toBeNull();
    expect(licenceOf(await d.me())).toBeNull();
    expect(await d.columns()).toEqual({
      registerNumber: null,
      personCode: null,
      verifiedBy: null,
      documentRef: null,
    });
  });

  it('refuses a 10-character person code and a malformed body without repeating either (failure)', async () => {
    const d = await driver(40);
    const mark = logs.length;

    const short = await d
      .adminPatch({ licence: { ...entry(), personCode: '010190-123' } })
      .expect(400);
    expect(messageOf(short)).toBe('validation_failed');

    // Single quotes are not JSON. The parser's own message quotes only a few
    // characters around the fault, so the searches below are for a fragment.
    const malformed = await http
      .patch(`/admin/drivers/${d.id}`)
      .set('authorization', adminAuth)
      .set('content-type', 'application/json')
      .send(`{"licence":{"registerNumber":"T-1","personCode":'${A}'}}`)
      .expect(400);
    expect(messageOf(malformed)).toBe('malformed_request');
    expect(malformed.text).not.toContain('sonCode');

    for (const text of [short.text, malformed.text, logTextSince(mark)])
      expect(text).not.toContain('010190');
    expect(await d.columns()).toEqual({
      registerNumber: null,
      personCode: null,
      verifiedBy: null,
      documentRef: null,
    });
  });

  it('a driver sending licence fields on their own profile changes nothing (failure)', async () => {
    const d = await licensedDriver(41);
    const before = await d.columns();
    const licence = { ...entry('T-9'), personCode: B };

    const beside = await d.patchMe({ isFemale: true, licence }).expect(200);
    expect(beside.body).toHaveProperty('isFemale', true);
    const alone = await d.patchMe({ licence }).expect(400);
    expect(messageOf(alone)).toBe('validation_failed');

    expect(await d.columns()).toEqual(before);
  });

  // The afterEach above searches every case's log lines for the clear codes;
  // this case adds the responses and this driver's ciphertext.
  it("the person code is in no response but the driver's own profile, and in no log line (failure)", async () => {
    const d = await driver(50);
    const adminGet = (path: string) =>
      http.get(path).set('authorization', adminAuth).expect(200);

    const write = await d
      .adminPatch({ licence: { ...entry(), personCode: A } })
      .expect(200);
    await licenceDriver(ctx.db, d.id); // a carrier and a card, to go online (#319)
    const responses = {
      'admin write': write,
      'admin list': await adminGet('/admin/drivers'),
      'admin detail': await adminGet(`/admin/drivers/${d.id}`),
      'own profile update': await d.patchMe({ isFemale: true }).expect(200),
      'own status update': await d.setStatus('online'),
    };
    await d.setStatus('offline');

    // The searches have something to find: the code is stored and readable,
    // each response is about this driver, and the log capture works.
    expect(licenceOf(await d.me())).toHaveProperty('personCode', A);
    for (const res of Object.values(responses))
      expect(res.text).toContain(d.id);
    expect(eventsSince(0, 'log')).toContain('driver.presence.status_changed');

    const ciphertext = (await d.stored()).split('.')[3]!;
    const searched = Object.entries(responses).map(
      ([name, res]) => [name, res.text] as const,
    );
    const leaks = [...searched, ['logs', logTextSince(0)] as const].flatMap(
      ([name, text]) =>
        [...CLEAR, ciphertext]
          .filter((secret) => text.includes(secret))
          .map((secret) => `${name}: ${secret}`),
    );
    expect(leaks).toEqual([]);
  });
});
