import { Logger } from '@nestjs/common';
import { carriers, drivers, users, vehicles } from '@taxi/db';
import { authSessionSchema, formatMessage, RT } from '@taxi/shared';
import { eq } from 'drizzle-orm';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import {
  approveDriver,
  closeClients,
  connectClient,
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../../test/harness';
import { APP_ENV, type Env } from '../../../common/config/env.schema';
import { CarriersRepository } from '../../carriers/carriers.repository';
import { DriversService } from '../drivers.service';
import {
  OFFLINE_NUDGE_DELAY_SECONDS,
  PRESENCE_DARK_AFTER_SECONDS,
} from '../location/driver-location.policy';
import { DriverPresenceRepository } from './driver-presence.repository';
import { DriverPresenceSweeper } from './driver-presence.sweeper';

/** `+371291` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371291', n);
const RIGA = { lat: 56.9512, lng: 24.1136 };
const DARK_MS = PRESENCE_DARK_AFTER_SECONDS * 1000;
const NUDGE_MS = OFFLINE_NUDGE_DELAY_SECONDS * 1000;
const token = (n: number) =>
  `ExponentPushToken[presence${String(n).padStart(14, '0')}]`;

/**
 * The whole chain over the real module graph: socket → ack → dark sweep /
 * disconnect cleanup → `offline_nudge_due_at` → nudge. The sweeper never
 * auto-starts under test, so every tick here is driven by hand with a clock
 * the case chooses — no sleeping.
 */
describe('driver presence: dark detection + nudge (integration, #14)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let port: number;
  let cityId: string;
  let sweeper: DriverPresenceSweeper;
  let plateSeq = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
    const server = ctx.app.getHttpServer() as { address(): AddressInfo | null };
    port = server.address()!.port;
    http = request(server as unknown as Parameters<typeof request>[0]);
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
    sweeper = ctx.app.get(DriverPresenceSweeper);
  });

  // Order matters: clients first, app second, or jest hangs on open handles.
  afterEach(closeClients);
  afterAll(async () => {
    await ctx.app.close();
  });

  /** Signs a driver in, gives them a car, optionally a push token. */
  async function driver(n: number, opts: { pushToken?: boolean } = {}) {
    const phone = p(n);
    await http
      .post('/auth/otp/request')
      .send({ phone, role: 'driver' })
      .expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    const session = authSessionSchema.parse(res.body);
    const auth = `Bearer ${session.accessToken}`;
    await http
      .post('/drivers/me/vehicles')
      .set('authorization', auth)
      .send({
        plate: `PN${String(++plateSeq).padStart(4, '0')}`,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        passengerSeats: 4,
      })
      .expect(201);
    if (opts.pushToken) {
      await http
        .put('/drivers/me/push-token')
        .set('authorization', auth)
        .send({ token: token(n) })
        .expect(204);
    }
    const id = session.user.id;
    await approveDriver(ctx.db, id);
    return {
      id,
      auth,
      token: token(n),
      setStatus: (status: 'online' | 'offline') =>
        http
          .put('/drivers/me/status')
          .set('authorization', auth)
          .send({ status })
          .expect(200),
      connect: () => connectClient(port, session.accessToken),
      row: async () =>
        (await ctx.db.select().from(drivers).where(eq(drivers.userId, id)))[0]!,
      sentTo: () => ctx.push.sent.filter((s) => s.token === token(n)),
    };
  }

  /** Online through the real route (Postgres + the seeded `seen` score), socket up, one ping acked. Returns the clock after the ack. */
  async function onlineAndPinged(d: Awaited<ReturnType<typeof driver>>) {
    await d.setStatus('online');
    const socket = await d.connect();
    const ack: unknown = await socket
      .timeout(1000)
      .emitWithAck(RT.driverLocation, {
        location: RIGA,
        at: new Date().toISOString(),
      });
    expect(ack).toEqual({ accepted: true });
    return { socket, T: Date.now() };
  }

  type Driver = Awaited<ReturnType<typeof driver>>;
  const nextPlate = () => `PN${String(++plateSeq).padStart(4, '0')}`;

  /** The id of the one car `driver()` gave them: read it before adding another. */
  async function onlyCar(d: Driver): Promise<string> {
    const cars = await ctx.db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(eq(vehicles.driverId, d.id));
    expect(cars).toHaveLength(1);
    return cars[0]!.id;
  }

  /** A further car, with no licence card until `approveDriver` runs again. */
  async function addCar(d: Driver): Promise<void> {
    await http
      .post('/drivers/me/vehicles')
      .set('authorization', d.auth)
      .send({
        plate: nextPlate(),
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        passengerSeats: 4,
      })
      .expect(201);
  }

  /** A new plate through the driver's own route, which clears the car's card. */
  async function changePlate(d: Driver, carId: string): Promise<void> {
    const res = await http
      .patch(`/drivers/me/vehicles/${carId}`)
      .set('authorization', d.auth)
      .send({ plate: nextPlate() })
      .expect(200);
    expect((res.body as { licenceCard: unknown }).licenceCard).toBeNull();
  }

  /** The stored date moves, not the tick's clock: Postgres compares it with its own today. */
  const expireCards = (d: Driver) =>
    ctx.db
      .update(vehicles)
      .set({ licenceCardExpiresOn: '2020-01-01' })
      .where(eq(vehicles.driverId, d.id));

  /** Offline by the licence gate. The null nudge is what tells it from the dark pass. */
  async function expectOffline(d: Driver): Promise<void> {
    const row = await d.row();
    expect(row.status).toBe('offline');
    expect(row.offlineNudgeDueAt).toBeNull();
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
  }

  async function expectPresent(
    d: Driver,
    status: 'online' | 'on_ride',
  ): Promise<void> {
    expect((await d.row()).status).toBe(status);
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(true);
  }

  async function cleanUp(d: Driver): Promise<void> {
    await ctx.db
      .update(drivers)
      .set({ status: 'offline', offlineNudgeDueAt: null })
      .where(eq(drivers.userId, d.id));
    await ctx.locations.markOffline(cityId, d.id);
  }

  it('marks a silent-but-connected driver dark, then nudges once the delay passes (expected)', async () => {
    const d = await driver(1, { pushToken: true });
    const { socket, T } = await onlineAndPinged(d);
    const log = jest.spyOn(Logger.prototype, 'log');

    try {
      // Just past the freshness window, on the sweeper's own clock.
      await sweeper.tick(T + DARK_MS + 1000);

      const row = await d.row();
      expect(row.status).toBe('offline');
      expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
      expect(socket.connected).toBe(true); // dark does not disconnect
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'driver.presence.status_changed',
          driverId: d.id,
          to: 'offline',
          reason: 'dark',
        }),
      );
      // Stamped relative to the tick's clock: due = tick + 30 s.
      const due = row.offlineNudgeDueAt!.getTime();
      expect(Math.abs(due - (T + DARK_MS + 1000 + NUDGE_MS))).toBeLessThan(
        1000,
      );
      expect(d.sentTo()).toHaveLength(0); // not yet

      await sweeper.tick(T + DARK_MS + 1000 + NUDGE_MS + 1000);

      expect(d.sentTo()).toHaveLength(1);
      expect(d.sentTo()[0]!.message).toEqual({
        title: formatMessage('lv', 'push.offline_nudge_title'),
        body: formatMessage('lv', 'push.offline_nudge_body'),
        data: { kind: 'offline_nudge' },
      });
      expect((await d.row()).offlineNudgeDueAt).toBeNull(); // the claim
    } finally {
      log.mockRestore();
    }
  });

  it('a lost socket takes the driver offline and the same delay nudges them (edge)', async () => {
    const d = await driver(2, { pushToken: true });
    const { socket } = await onlineAndPinged(d);

    socket.close();
    await waitFor(async () => (await d.row()).status === 'offline');
    expect((await d.row()).offlineNudgeDueAt).not.toBeNull();

    await sweeper.tick(Date.now() + NUDGE_MS + 1000);

    expect(d.sentTo()).toHaveLength(1);
  });

  it('a reconnect inside the delay cancels the nudge (edge — a tunnel is not a reason to buzz)', async () => {
    const d = await driver(3, { pushToken: true });
    const { socket } = await onlineAndPinged(d);
    socket.close();
    await waitFor(async () => (await d.row()).status === 'offline');

    await d.setStatus('online'); // what the app does on `connect`

    expect((await d.row()).offlineNudgeDueAt).toBeNull();
    await sweeper.tick(Date.now() + NUDGE_MS + 1000);
    expect(d.sentTo()).toHaveLength(0);

    await d.setStatus('offline'); // leave nothing for later ticks to sweep
  });

  it('skips the nudge for a driver with no token (failure — nothing to send to)', async () => {
    const d = await driver(4);
    const { T } = await onlineAndPinged(d);
    const before = ctx.push.sent.length;

    await sweeper.tick(T + DARK_MS + 1000);
    await sweeper.tick(T + DARK_MS + 1000 + NUDGE_MS + 1000);

    expect(ctx.push.sent).toHaveLength(before);
    expect((await d.row()).offlineNudgeDueAt).toBeNull(); // claimed, then skipped
  });

  it('forgets the token on DeviceNotRegistered (failure)', async () => {
    const d = await driver(5, { pushToken: true });
    const { T } = await onlineAndPinged(d);

    await sweeper.tick(T + DARK_MS + 1000);
    ctx.push.nextResult = { ok: false, reason: 'device_not_registered' };
    await sweeper.tick(T + DARK_MS + 1000 + NUDGE_MS + 1000);

    expect(d.sentTo()).toHaveLength(1);
    expect((await d.row()).pushToken).toBeNull();
  });

  it('a driver who went online and never pinged is dark after the window too (edge — the seeded seen score)', async () => {
    const d = await driver(6);
    await d.setStatus('online');
    const T = Date.now();

    await sweeper.tick(T + DARK_MS + 1000);

    expect((await d.row()).status).toBe('offline');
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
  });

  it('never sweeps an on_ride driver, however silent (edge — #11 owns that status)', async () => {
    const d = await driver(7);
    const { T } = await onlineAndPinged(d);
    await ctx.db
      .update(drivers)
      .set({ status: 'on_ride' })
      .where(eq(drivers.userId, d.id));

    try {
      await sweeper.tick(T + DARK_MS + 1000);

      expect((await d.row()).status).toBe('on_ride');
      expect(ctx.locations.isOnline(cityId, d.id)).toBe(true);
    } finally {
      await ctx.db
        .update(drivers)
        .set({ status: 'offline' })
        .where(eq(drivers.userId, d.id));
      await ctx.locations.markOffline(cityId, d.id);
    }
  });

  it('drops a Redis member whose row says offline instead of revisiting it every tick (edge — the half-written offline)', async () => {
    const d = await driver(8);
    const { T } = await onlineAndPinged(d);
    // A Postgres write that landed while the Redis one did not: the board
    // shows the driver, dispatch cannot reach them, and nothing revisited it.
    await ctx.db
      .update(drivers)
      .set({ status: 'offline' })
      .where(eq(drivers.userId, d.id));
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(true);

    await sweeper.tick(T + DARK_MS + 1000);

    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
    expect((await d.row()).status).toBe('offline');
  });

  it("a claim to on_ride that lands mid-sweep keeps Redis presence — the ride's position feed is not stranded (edge — the read/UPDATE race)", async () => {
    const d = await driver(9);
    const { T } = await onlineAndPinged(d);
    const presence = ctx.app.get(DriverPresenceRepository);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    // The race, made deterministic: #11's claim lands between the service's
    // read (`online`) and its conditional UPDATE.
    const original = presence.markOfflineByServer.bind(presence);
    jest
      .spyOn(presence, 'markOfflineByServer')
      .mockImplementationOnce(async (userId, due) => {
        await ctx.db
          .update(drivers)
          .set({ status: 'on_ride' })
          .where(eq(drivers.userId, userId));
        return original(userId, due);
      });

    try {
      await sweeper.tick(T + DARK_MS + 1000);

      expect((await d.row()).status).toBe('on_ride');
      expect(ctx.locations.isOnline(cityId, d.id)).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'driver.presence.offline_skipped',
          reason: 'dark',
          status: 'on_ride',
          presenceRestored: true,
        }),
      );
    } finally {
      warn.mockRestore();
      await ctx.db
        .update(drivers)
        .set({ status: 'offline' })
        .where(eq(drivers.userId, d.id));
      await ctx.locations.markOffline(cityId, d.id);
    }
  });

  it('a mid-ride online re-assert keeps fixes flowing — the reason F3 answers 200 (expected — review F39)', async () => {
    const d = await driver(10);
    const { socket } = await onlineAndPinged(d);
    await ctx.db
      .update(drivers)
      .set({ status: 'on_ride' })
      .where(eq(drivers.userId, d.id));

    try {
      // The Wi-Fi handover: on reconnect the app re-asserts `online`. F3 made
      // this a 200 instead of a 409 so the toggle would not flip.
      await d.setStatus('online');

      // …but the 200 only earns its keep if fixes still land. Ingest gates on
      // Redis set membership, so this ack is the property — nothing else in
      // the suite pins it, and the 200 alone would pass while the stream was
      // dead.
      const ack: unknown = await socket
        .timeout(1000)
        .emitWithAck(RT.driverLocation, {
          location: RIGA,
          at: new Date().toISOString(),
        });
      expect(ack).toEqual({ accepted: true });
      expect((await d.row()).status).toBe('on_ride');
    } finally {
      await ctx.db
        .update(drivers)
        .set({ status: 'offline' })
        .where(eq(drivers.userId, d.id));
      await ctx.locations.markOffline(cityId, d.id);
    }
  });

  it('a driver held online mid-ride is not nudged once the ride ends — the stream they kept IS the proof of life (failure — #141)', async () => {
    // #141's harm, api half. Pre-fix the app tore its stream down on the
    // refused offline put, so when `releaseFromRide` put the row back to
    // `online` the driver re-entered the swept population with a stale `seen`
    // score: flipped offline and buzzed for a ride they had just finished.
    // The fix keeps the stream up, so the score stays fresh and the dark pass
    // skips them.
    //
    // The PAIR is the point. `held` alone would pass vacuously — a driver who
    // never enters the swept population is trivially never stamped. `stopped`
    // runs the identical sequence with the pre-fix outcome (nothing lands
    // after the refusal) and MUST be stamped on the same tick, or these
    // assertions discriminate nothing.
    const held = await driver(11, { pushToken: true });
    const stopped = await driver(12, { pushToken: true });
    const { socket: heldSocket } = await onlineAndPinged(held);
    await onlineAndPinged(stopped);

    // Both get claimed for a ride. No route writes `on_ride` — that is #11's.
    for (const d of [held, stopped]) {
      await ctx.db
        .update(drivers)
        .set({ status: 'on_ride' })
        .where(eq(drivers.userId, d.id));
    }

    try {
      // The #141 trigger on both: tapping OFF mid-ride is refused.
      for (const d of [held, stopped]) {
        const res = await http
          .put('/drivers/me/status')
          .set('authorization', d.auth)
          .send({ status: 'offline' })
          .expect(409);
        expect((res.body as { message: string }).message).toBe(
          'driver_on_ride',
        );
      }

      // What the fix buys: `held` never stopped, so a real fix still lands
      // through the socket and refreshes the score on the SERVER clock —
      // `driver-location.service.ts:54` ignores the ping's own `at`, so this
      // has to be a real accepted fix and cannot be faked with a timestamp.
      const ack: unknown = await heldSocket
        .timeout(1000)
        .emitWithAck(RT.driverLocation, {
          location: RIGA,
          at: new Date().toISOString(),
        });
      expect(ack).toEqual({ accepted: true });

      // `stopped` is the pre-fix app: nothing lands after the refusal, so the
      // score ages. Aged rather than slept — a torn-down stream leaves exactly
      // this behind, an online member whose last proof of life is old.
      await ctx.locations.markOnline(
        cityId,
        stopped.id,
        Date.now() - DARK_MS - 5000,
      );

      // The ride ends for both, through the real service. `releaseFromRide` is
      // `on_ride → online` and never touches Redis (`drivers.service.ts:221`),
      // so from here the `seen` score alone decides who gets swept.
      const driversService = ctx.app.get(DriversService);
      for (const d of [held, stopped]) {
        expect(await driversService.releaseFromRide(d.id)).toBe(true);
      }

      const now = Date.now();
      await sweeper.tick(now + 1000);

      // Fresh score → the dark pass skips them, so nothing is ever stamped.
      // This is the api half of run-sheet step 7.
      const heldRow = await held.row();
      expect(heldRow.status).toBe('online');
      expect(heldRow.offlineNudgeDueAt).toBeNull();
      expect(ctx.locations.isOnline(cityId, held.id)).toBe(true);

      // Same tick, same sequence, opposite outcome — the contrast that makes
      // the three assertions above mean something.
      const stoppedRow = await stopped.row();
      expect(stoppedRow.status).toBe('offline');
      expect(stoppedRow.offlineNudgeDueAt).not.toBeNull();

      // …and it really would have buzzed. `held` survives this second tick on
      // its own merits: DARK (60 s) outlasts NUDGE (30 s), so its score is
      // still inside the window rather than being spared by luck.
      await sweeper.tick(now + 1000 + NUDGE_MS + 1000);

      expect(stopped.sentTo()).toHaveLength(1);
      expect(stopped.sentTo()[0]!.message.data).toEqual({
        kind: 'offline_nudge',
      });
      expect(held.sentTo()).toHaveLength(0);
      expect((await held.row()).status).toBe('online');
    } finally {
      for (const d of [held, stopped]) {
        await ctx.db
          .update(drivers)
          .set({ status: 'offline', offlineNudgeDueAt: null })
          .where(eq(drivers.userId, d.id));
        await ctx.locations.markOffline(cityId, d.id);
      }
    }
  });

  // Every tick below is at `T + 1000`, well inside the dark window, so only
  // the licence gate can take these drivers offline.

  it('licence gate T1 (#364): a plate change takes the driver offline, and the app gets the reason (expected)', async () => {
    const d = await driver(13);
    const { socket, T } = await onlineAndPinged(d);
    await changePlate(d, await onlyCar(d));
    const log = jest.spyOn(Logger.prototype, 'log');

    try {
      await sweeper.tick(T + 1000);

      await expectOffline(d);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'driver.presence.status_changed',
          driverId: d.id,
          to: 'offline',
          reason: 'ineligible',
        }),
      );
    } finally {
      log.mockRestore();
    }

    // What the app does next: its fix is refused, so it re-asserts `online`
    // once, and that 409 carries the reason it shows.
    const ack: unknown = await socket
      .timeout(1000)
      .emitWithAck(RT.driverLocation, {
        location: RIGA,
        at: new Date().toISOString(),
      });
    expect(ack).toEqual({ accepted: false, reason: 'not_online' });
    const res = await http
      .put('/drivers/me/status')
      .set('authorization', d.auth)
      .send({ status: 'online' })
      .expect(409);
    expect((res.body as { message: string }).message).toBe('licence_invalid');
    await expectOffline(d);
  });

  it.each([
    { what: "the car's licence card", n: 14, expire: expireCards },
    {
      what: "the carrier's licence",
      n: 15,
      expire: async (d: Driver) =>
        ctx.db
          .update(carriers)
          .set({ licenceExpiresOn: '2020-01-01' })
          .where(eq(carriers.id, (await d.row()).carrierId!)),
    },
  ])(
    'licence gate T2 (#364): $what expiring while online takes the driver offline (edge)',
    async ({ n, expire }) => {
      const d = await driver(n);
      const { T } = await onlineAndPinged(d);
      await expire(d);

      await sweeper.tick(T + 1000);

      await expectOffline(d);
    },
  );

  it('licence gate T3 (#364): suspending the carrier takes its online driver offline (edge)', async () => {
    const d = await driver(16);
    const admin = await insertUser(ctx.db, { phone: p(17), role: 'admin' });
    const { T } = await onlineAndPinged(d);
    const decided = await ctx.app
      .get(CarriersRepository)
      .decide((await d.row()).carrierId!, admin.id, {
        decision: 'suspend',
        reasonCode: 'suspend_safety_concern',
        reasonText: null,
      });
    expect(decided.outcome).toBe('ok');

    await sweeper.tick(T + 1000);

    await expectOffline(d);
  });

  it('licence gate T4 (#364): a second car with a valid card keeps the driver online (edge)', async () => {
    const d = await driver(18);
    const firstCar = await onlyCar(d);
    await addCar(d);
    await approveDriver(ctx.db, d.id); // gives the second car its card
    const { T } = await onlineAndPinged(d);

    try {
      await changePlate(d, firstCar);

      await sweeper.tick(T + 1000);

      await expectPresent(d, 'online');
    } finally {
      await cleanUp(d);
    }
  });

  it('licence gate T5 (#364): a card expiring mid-ride interrupts nothing until the ride ends (edge)', async () => {
    const d = await driver(19);
    const { T } = await onlineAndPinged(d);
    await ctx.db
      .update(drivers)
      .set({ status: 'on_ride' })
      .where(eq(drivers.userId, d.id));

    try {
      await expireCards(d);
      await sweeper.tick(T + 1000);
      await expectPresent(d, 'on_ride');

      expect(await ctx.app.get(DriversService).releaseFromRide(d.id)).toBe(
        true,
      );
      await sweeper.tick(T + 2000);
      await expectOffline(d);
    } finally {
      await cleanUp(d);
    }
  });

  it('licence gate T8 (#364): drops a fresh Redis member whose row already says offline (edge)', async () => {
    const d = await driver(21);
    const { T } = await onlineAndPinged(d);
    await expireCards(d);
    await ctx.db
      .update(drivers)
      .set({ status: 'offline' })
      .where(eq(drivers.userId, d.id));
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(true);

    await sweeper.tick(T + 1000);

    await expectOffline(d);
  });

  it('licence gate T11 (#364): the driver is pushed the reason once, in their language, and never the come-back nudge (expected)', async () => {
    const d = await driver(20, { pushToken: true });
    await ctx.db
      .update(users)
      .set({ language: 'ru' })
      .where(eq(users.id, d.id));
    const { T } = await onlineAndPinged(d);
    await expireCards(d);

    await sweeper.tick(T + 1000);
    await waitFor(() => d.sentTo().length > 0); // the pass does not await it
    await sweeper.tick(T + 1000 + NUDGE_MS + 1000);

    expect(d.sentTo().map((s) => s.message)).toEqual([
      {
        title: formatMessage('ru', 'push.offline_nudge_title'),
        body: formatMessage('ru', 'driver.error.licence_invalid'),
        data: { kind: 'licence_invalid' },
      },
    ]);
  });
});

/** Polls `check` up to `timeoutMs`; the disconnect handler is async relative to close. */
async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline)
      throw new Error(`timed out waiting for: ${check.toString()}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
