import {
  carriers,
  carrierVersions,
  drivers,
  vehicles,
  vehicleVersions,
} from '@taxi/db';
import {
  adminDriverDetailSchema,
  authSessionSchema,
  carrierSchema,
  vehicleSchema,
} from '@taxi/shared';
import { asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { AuthTokenService } from '../auth';

/** `+371360` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371360', n);

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

/**
 * A register number no other test has used: carriers can never be deleted and
 * the test database lives for the whole run. 11 hex characters, never the
 * seed's `00000000000`.
 */
const regNo = () => randomUUID().replace(/-/g, '').slice(0, 11);

const licence = (expiresOn = '2027-03-31') => ({
  number: 'ATD-0001',
  expiresOn,
  documentRef: 'scan-0001.pdf',
});

const carrierBody = (registerNumber = regNo()) => ({
  legalName: 'SIA Pārvadātājs',
  registerNumber,
  vatStatus: 'registered',
  licence: licence(),
});

const CARD = {
  number: 'KK-0001',
  expiresOn: '2027-03-31',
  documentRef: 'card-0001.pdf',
};

describe('carriers and licence cards (#319, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let adminAuth: string;
  let dispatcherAuth: string;
  let driverAuth: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    const tokens = ctx.app.get(AuthTokenService);
    const bearer = async (
      n: number,
      role: 'admin' | 'dispatcher' | 'driver',
    ) => {
      const u = await insertUser(ctx.db, { phone: p(n), role });
      return `Bearer ${(await tokens.issue({ id: u.id, role })).accessToken}`;
    };
    adminAuth = await bearer(1, 'admin');
    dispatcherAuth = await bearer(2, 'dispatcher');
    driverAuth = await bearer(3, 'driver');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  async function signIn(phone: string) {
    await http
      .post('/auth/otp/request')
      .send({ phone, role: 'driver' })
      .expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    return authSessionSchema.parse(res.body);
  }

  /** Plates are unique among active cars platform-wide; `CR` is this file's. */
  let plateSeq = 0;
  const nextPlate = () => `CR${String(++plateSeq).padStart(4, '0')}`;

  const addCar = async (auth: string, plate = nextPlate()) => {
    const res = await http
      .post('/drivers/me/vehicles')
      .set('authorization', auth)
      .send({
        plate,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        passengerSeats: 4,
      })
      .expect(201);
    return vehicleSchema.parse(res.body);
  };

  /** A self-registered driver with one car — `pending`, as sign-up leaves them. */
  async function pendingDriver(n: number) {
    const session = await signIn(p(n));
    const auth = `Bearer ${session.accessToken}`;
    return { id: session.user.id, auth, car: await addCar(auth) };
  }

  const createCarrier = async (body: object = carrierBody()) =>
    carrierSchema.parse(
      (
        await http
          .post('/admin/carriers')
          .set('authorization', adminAuth)
          .send(body)
          .expect(201)
      ).body,
    );

  const patchDriver = (id: string, body: object, auth = adminAuth) =>
    http.patch(`/admin/drivers/${id}`).set('authorization', auth).send(body);

  const patchCar = (id: string, body: object, auth = adminAuth) =>
    http.patch(`/admin/vehicles/${id}`).set('authorization', auth).send(body);

  const carrierRow = async (id: string) =>
    (await ctx.db.select().from(carriers).where(eq(carriers.id, id)))[0]!;
  const driverRow = async (id: string) =>
    (await ctx.db.select().from(drivers).where(eq(drivers.userId, id)))[0]!;
  const carRow = async (id: string) =>
    (await ctx.db.select().from(vehicles).where(eq(vehicles.id, id)))[0]!;

  /** The `previous` jsonb of every version row of one car, oldest first. */
  const carVersions = async (vehicleId: string) =>
    (
      await ctx.db
        .select({ previous: vehicleVersions.previous })
        .from(vehicleVersions)
        .where(eq(vehicleVersions.vehicleId, vehicleId))
        .orderBy(asc(vehicleVersions.seq))
    ).map((r) => r.previous as Record<string, unknown>);

  const carrierVersionsOf = async (carrierId: string) =>
    (
      await ctx.db
        .select({ previous: carrierVersions.previous })
        .from(carrierVersions)
        .where(eq(carrierVersions.carrierId, carrierId))
        .orderBy(asc(carrierVersions.seq))
    ).map((r) => r.previous as Record<string, unknown>);

  describe('/admin/carriers', () => {
    it('refuses a 10-character register number (failure)', async () => {
      const res = await http
        .post('/admin/carriers')
        .set('authorization', adminAuth)
        .send(carrierBody(regNo().slice(0, 10)))
        .expect(400);
      expect(messageOf(res)).toBe('validation_failed');
    });

    it('refuses a register number already used, on POST and on PATCH (failure)', async () => {
      const first = await createCarrier();
      const second = await createCarrier();

      const post = await http
        .post('/admin/carriers')
        .set('authorization', adminAuth)
        .send(carrierBody(first.registerNumber))
        .expect(409);
      expect(messageOf(post)).toBe('register_number_taken');

      const patch = await http
        .patch(`/admin/carriers/${second.id}`)
        .set('authorization', adminAuth)
        .send({ registerNumber: first.registerNumber })
        .expect(409);
      expect(messageOf(patch)).toBe('register_number_taken');
      expect((await carrierRow(second.id)).registerNumber).toBe(
        second.registerNumber,
      );
    });

    it('answers 404 carrier_not_found to GET and PATCH of an unknown id (failure)', async () => {
      const unknown = randomUUID();
      const get = await http
        .get(`/admin/carriers/${unknown}`)
        .set('authorization', adminAuth)
        .expect(404);
      expect(messageOf(get)).toBe('carrier_not_found');
      const patch = await http
        .patch(`/admin/carriers/${unknown}`)
        .set('authorization', adminAuth)
        .send({ legalName: 'SIA Neviens' })
        .expect(404);
      expect(messageOf(patch)).toBe('carrier_not_found');
    });

    it('ignores status and licence.verifiedBy from the body on POST and PATCH (edge — server-set)', async () => {
      const created = await http
        .post('/admin/carriers')
        .set('authorization', adminAuth)
        .send({
          ...carrierBody(),
          status: 'active',
          licence: { ...licence(), verifiedBy: 'atd_lookup' },
        })
        .expect(201);
      const carrier = carrierSchema.parse(created.body);
      expect(carrier.status).toBe('pending');
      expect(carrier.licence.verifiedBy).toBe('admin_document_check');

      const patched = await http
        .patch(`/admin/carriers/${carrier.id}`)
        .set('authorization', adminAuth)
        .send({
          legalName: 'SIA Labots',
          status: 'active',
          licence: { ...licence('2028-03-31'), verifiedBy: 'atd_lookup' },
        })
        .expect(200);
      expect(carrierSchema.parse(patched.body)).toMatchObject({
        legalName: 'SIA Labots',
        status: 'pending',
        licence: {
          expiresOn: '2028-03-31',
          verifiedBy: 'admin_document_check',
        },
      });

      const row = await carrierRow(carrier.id);
      expect(row.status).toBe('pending');
      expect(row.licenceVerifiedBy).toBe('admin_document_check');

      // A body of only `status` strips to empty and is refused.
      const empty = await http
        .patch(`/admin/carriers/${carrier.id}`)
        .set('authorization', adminAuth)
        .send({ status: 'active' })
        .expect(400);
      expect(messageOf(empty)).toBe('validation_failed');
      expect((await carrierRow(carrier.id)).status).toBe('pending');
    });

    it('a licence expiry correction keeps the old expiry in one version row; the same save again writes none (expected + edge)', async () => {
      const carrier = await createCarrier();
      expect(await carrierVersionsOf(carrier.id)).toEqual([]);

      for (let i = 0; i < 2; i++) {
        const res = await http
          .patch(`/admin/carriers/${carrier.id}`)
          .set('authorization', adminAuth)
          .send({ licence: licence('2028-03-31') })
          .expect(200);
        expect(carrierSchema.parse(res.body).licence.expiresOn).toBe(
          '2028-03-31',
        );
      }

      const versions = await carrierVersionsOf(carrier.id);
      expect(versions).toHaveLength(1);
      expect(versions[0]!.licence_expires_on).toBe('2027-03-31');
    });
  });

  it('links a carrier to a driver and a car, records the card and flag, and reads them back as sent (expected)', async () => {
    const body = carrierBody();
    const carrier = await createCarrier(body);
    const d = await pendingDriver(10);

    await patchDriver(d.id, { carrierId: carrier.id }).expect(200);
    await patchCar(d.car.id, { carrierId: carrier.id }).expect(200);
    await patchCar(d.car.id, {
      licenceCard: { ...CARD, verifiedBy: 'atd_lookup' },
      wheelchairAccessible: true,
    }).expect(200);

    const got = await http
      .get(`/admin/carriers/${carrier.id}`)
      .set('authorization', adminAuth)
      .expect(200);
    expect(got.body).toMatchObject({
      id: carrier.id,
      legalName: body.legalName,
      registerNumber: body.registerNumber,
      vatStatus: body.vatStatus,
      status: 'pending',
      licence: { ...body.licence, verifiedBy: 'admin_document_check' },
    });
    expect(got.body).not.toHaveProperty('payoutAccountRef');

    const list = await http
      .get('/admin/carriers')
      .set('authorization', adminAuth)
      .expect(200);
    expect(
      carrierSchema
        .array()
        .parse(list.body)
        .map((c) => c.id),
    ).toContain(carrier.id);

    const detail = await http
      .get(`/admin/drivers/${d.id}`)
      .set('authorization', adminAuth)
      .expect(200);
    const parsed = adminDriverDetailSchema.parse(detail.body);
    expect(parsed.profile.carrierId).toBe(carrier.id);
    const raw = (detail.body as { vehicles: Record<string, unknown>[] })
      .vehicles;
    expect(raw).toHaveLength(1);
    expect(raw[0]).toMatchObject({
      id: d.car.id,
      carrierId: carrier.id,
      wheelchairAccessible: true,
      // The expiry is calendar text, unchanged by any timezone.
      licenceCard: { ...CARD, verifiedBy: 'admin_document_check' },
    });

    // A later partial PATCH that omits them leaves link, card and flag alone.
    const later = await patchCar(d.car.id, { make: 'Škoda' }).expect(200);
    expect(later.body).toMatchObject({
      make: 'Škoda',
      carrierId: carrier.id,
      wheelchairAccessible: true,
      licenceCard: { ...CARD, verifiedBy: 'admin_document_check' },
    });
    await patchDriver(d.id, { isFemale: true }).expect(200);
    expect((await driverRow(d.id)).carrierId).toBe(carrier.id);
    expect((await carRow(d.car.id)).carrierId).toBe(carrier.id);
  });

  it("the driver's own routes change no carrier link, card or flag (edge — admin-only fields)", async () => {
    const linked = await createCarrier();
    const other = await createCarrier();
    const d = await pendingDriver(11);
    await patchDriver(d.id, { carrierId: linked.id }).expect(200);
    await patchCar(d.car.id, {
      carrierId: linked.id,
      licenceCard: CARD,
      wheelchairAccessible: true,
    }).expect(200);

    const adminOnly = {
      carrierId: other.id,
      licenceCard: { ...CARD, number: 'KK-9999', verifiedBy: 'atd_lookup' },
      wheelchairAccessible: true,
    };

    // A new car starts at the column defaults whatever the body says.
    const created = await http
      .post('/drivers/me/vehicles')
      .set('authorization', d.auth)
      .send({
        plate: nextPlate(),
        make: 'Toyota',
        model: 'Prius',
        year: 2020,
        passengerSeats: 4,
        ...adminOnly,
      })
      .expect(201);
    expect(created.body).toHaveProperty('carrierId', null);
    expect(created.body).toHaveProperty('licenceCard', null);
    expect(created.body).toHaveProperty('wheelchairAccessible', false);
    const newRow = await carRow((created.body as { id: string }).id);
    expect(newRow.carrierId).toBeNull();
    expect(newRow.licenceCardNumber).toBeNull();
    expect(newRow.wheelchairAccessible).toBe(false);

    // The linked car: the valid field lands, the admin-only ones do not.
    const own = await http
      .patch(`/drivers/me/vehicles/${d.car.id}`)
      .set('authorization', d.auth)
      .send({ model: 'Superb', ...adminOnly, wheelchairAccessible: false })
      .expect(200);
    expect(own.body).toMatchObject({
      model: 'Superb',
      carrierId: linked.id,
      wheelchairAccessible: true,
      licenceCard: { ...CARD, verifiedBy: 'admin_document_check' },
    });

    const profile = await http
      .patch('/drivers/me')
      .set('authorization', d.auth)
      .send({ isFemale: true, carrierId: other.id })
      .expect(200);
    expect(profile.body).toHaveProperty('carrierId', linked.id);
    expect((await driverRow(d.id)).carrierId).toBe(linked.id);
    const car = await carRow(d.car.id);
    expect(car.carrierId).toBe(linked.id);
    expect(car.licenceCardNumber).toBe(CARD.number);
    expect(car.wheelchairAccessible).toBe(true);
  });

  it('a body of only admin-only fields on a driver route strips to empty and is refused (failure)', async () => {
    const d = await pendingDriver(12);
    const res = await http
      .patch(`/drivers/me/vehicles/${d.car.id}`)
      .set('authorization', d.auth)
      .send({ wheelchairAccessible: true, licenceCard: CARD })
      .expect(400);
    expect(messageOf(res)).toBe('validation_failed');
    expect((await carRow(d.car.id)).wheelchairAccessible).toBe(false);
  });

  it('an unknown carrier is a 404 that leaves the link; null then unlinks and clears the card (failure → expected)', async () => {
    const carrier = await createCarrier();
    const d = await pendingDriver(13);
    await patchDriver(d.id, { carrierId: carrier.id }).expect(200);
    await patchCar(d.car.id, {
      carrierId: carrier.id,
      licenceCard: CARD,
    }).expect(200);

    const unknown = randomUUID();
    expect(
      messageOf(await patchDriver(d.id, { carrierId: unknown }).expect(404)),
    ).toBe('carrier_not_found');
    expect(
      messageOf(await patchCar(d.car.id, { carrierId: unknown }).expect(404)),
    ).toBe('carrier_not_found');
    expect((await driverRow(d.id)).carrierId).toBe(carrier.id);
    expect((await carRow(d.car.id)).carrierId).toBe(carrier.id);

    const unlinked = await patchDriver(d.id, { carrierId: null }).expect(200);
    expect(
      (unlinked.body as { profile: Record<string, unknown> }).profile,
    ).toHaveProperty('carrierId', null);
    const cleared = await patchCar(d.car.id, {
      carrierId: null,
      licenceCard: null,
    }).expect(200);
    expect(cleared.body).toHaveProperty('carrierId', null);
    expect(cleared.body).toHaveProperty('licenceCard', null);

    expect((await driverRow(d.id)).carrierId).toBeNull();
    const car = await carRow(d.car.id);
    expect(car).toMatchObject({
      carrierId: null,
      licenceCardNumber: null,
      licenceCardExpiresOn: null,
      licenceCardVerifiedBy: null,
      licenceCardDocumentRef: null,
    });
  });

  it('refuses driver and dispatcher tokens (403) and anonymous (401) on every carrier route and carrier write (failure)', async () => {
    const carrier = await createCarrier();
    const d = await pendingDriver(14);
    const refusedNumber = regNo();
    const routes = [
      () => http.get('/admin/carriers'),
      () => http.get(`/admin/carriers/${carrier.id}`),
      () => http.post('/admin/carriers').send(carrierBody(refusedNumber)),
      () =>
        http
          .patch(`/admin/carriers/${carrier.id}`)
          .send({ legalName: 'SIA Nav' }),
      () =>
        http.patch(`/admin/drivers/${d.id}`).send({ carrierId: carrier.id }),
      () =>
        http
          .patch(`/admin/vehicles/${d.car.id}`)
          .send({ carrierId: carrier.id }),
    ];
    for (const route of routes) {
      // The message, not the status: `insufficient_role` is only the guard's.
      for (const auth of [driverAuth, dispatcherAuth, d.auth]) {
        const res = await route().set('authorization', auth).expect(403);
        expect(messageOf(res)).toBe('insufficient_role');
      }
      await route().expect(401);
    }
    // Nothing got through.
    expect(
      await ctx.db
        .select()
        .from(carriers)
        .where(eq(carriers.registerNumber, refusedNumber)),
    ).toEqual([]);
    expect((await carrierRow(carrier.id)).legalName).toBe(
      carrierBody().legalName,
    );
    expect((await driverRow(d.id)).carrierId).toBeNull();
    expect((await carRow(d.car.id)).carrierId).toBeNull();
  });

  describe('vehicle history (vehicle_versions)', () => {
    it('a driver plate change writes one version row with the old plate; the same save again writes none (expected + edge)', async () => {
      const session = await signIn(p(20));
      const auth = `Bearer ${session.accessToken}`;
      const car = await addCar(auth, 'OLD3601');

      for (let i = 0; i < 2; i++)
        await http
          .patch(`/drivers/me/vehicles/${car.id}`)
          .set('authorization', auth)
          .send({ plate: 'NEW3601' })
          .expect(200);

      const versions = await carVersions(car.id);
      expect(versions).toHaveLength(1);
      expect(versions[0]!.plate).toBe('OLD3601');
    });

    it('an admin plate change writes one version row with the old plate; the same save again writes none (expected + edge)', async () => {
      const session = await signIn(p(21));
      const car = await addCar(`Bearer ${session.accessToken}`, 'OLD3602');

      for (let i = 0; i < 2; i++)
        await patchCar(car.id, { plate: 'NEW3602' }).expect(200);

      const versions = await carVersions(car.id);
      expect(versions).toHaveLength(1);
      expect(versions[0]!.plate).toBe('OLD3602');
    });

    it('a refused plate change (plate_taken) writes no version row (failure)', async () => {
      const session = await signIn(p(22));
      const auth = `Bearer ${session.accessToken}`;
      const taken = await addCar(auth);
      const car = await addCar(auth);

      await http
        .patch(`/drivers/me/vehicles/${car.id}`)
        .set('authorization', auth)
        .send({ plate: taken.plate })
        .expect(409);
      expect(await carVersions(car.id)).toEqual([]);
    });

    it('retiring a car writes one version row whose previous retired_at is null (expected)', async () => {
      const d = await pendingDriver(23);
      await http
        .post(`/drivers/me/vehicles/${d.car.id}/retire`)
        .set('authorization', d.auth)
        .expect(204);

      const versions = await carVersions(d.car.id);
      expect(versions).toHaveLength(1);
      expect(versions[0]!.retired_at).toBeNull();
      expect((await carRow(d.car.id)).retiredAt).not.toBeNull();
    });
  });
});
