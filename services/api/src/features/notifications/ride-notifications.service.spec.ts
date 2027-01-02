import { Logger } from '@nestjs/common';
import {
  formatMessage,
  MAX_ORDER_CARS,
  SMS_DRIVER_NAME_MAX_CHARS,
  SMS_ETA_MAX_DISPLAY_MINUTES,
  TRACKING_LINK_HOST_MAX_CHARS,
  type PushDeliveryResult,
  type PushMessage,
  type PushProvider,
  type Ride,
  type RideStatus,
  type SmsProvider,
  smsSegments,
} from '@taxi/shared';
import type { Env } from '../../common/config/env.schema';
import type { DriverLocationStore } from '../drivers';
import type { RealtimeService } from '../realtime';
import type { TransitionedRide } from '../rides';
import { RideNotificationsService } from './ride-notifications.service';
import type {
  NotifiableRide,
  NotificationsRepository,
} from './notifications.repository';

const RIDE_ID = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const ORDER_ID = '11111111-2222-4333-8444-555555555555';
const RIDER_ID = '99999999-8888-4777-8666-555555555555';
const DRIVER_ID = 'bb1f2c3e-4b5a-6c7d-8e9f-0a1b2c3d4e12';
const VEHICLE_ID = 'cc2e3d4f-5a6b-4c7d-8e9f-1b2c3d4e5f01';
const TOKEN = 'Ab3_-6qhTGplK0vw'; // 16 base64url chars, post-#136
/** A rider's registered Expo token (#17) — `expoPushTokenSchema`'s shape. */
const PUSH_TOKEN = 'ExponentPushToken[rider0000000000000]';
const BASE_URL = 'http://localhost:3000';
/** What `trackingLink` emits from BASE_URL: no scheme (#136). */
const SMS_HOST = 'localhost:3000';

const PICKUP = { lat: 56.9496, lng: 24.1052 };

function ride(overrides: Partial<Ride> = {}): Ride {
  return {
    id: RIDE_ID,
    riderId: RIDER_ID,
    bookingChannel: 'phone',
    trackingToken: TOKEN,
    // A real `Ride` always has it: `rideRequestSchema` defaults it to 1.
    request: { vehicleCount: 1 } as Ride['request'],
    ...overrides,
  } as Ride;
}

/** A phone order's cars (#22), in leg order, each with its own 16-character token. */
function phoneOrder(count: number): Ride[] {
  return Array.from({ length: count }, (_, i) =>
    ride({
      id: `3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0${i}`,
      trackingToken: `Order22carToken${i}`,
      request: { vehicleCount: count } as Ride['request'],
    }),
  );
}

function transitioned(status: RideStatus): TransitionedRide {
  return {
    id: RIDE_ID,
    orderId: ORDER_ID,
    status,
    riderId: RIDER_ID,
    driverId: DRIVER_ID,
    geozoneId: null,
    createdAt: new Date('2026-08-10T10:00:00.000Z'),
  };
}

function notifiable(overrides: Partial<NotifiableRide> = {}): NotifiableRide {
  return {
    id: RIDE_ID,
    orderId: ORDER_ID,
    status: 'accepted',
    riderId: RIDER_ID,
    driverId: DRIVER_ID,
    vehicleId: VEHICLE_ID,
    bookingChannel: 'phone',
    trackingToken: TOKEN,
    request: {
      pickup: { location: PICKUP, address: 'Brīvības iela 1' },
      destination: {
        location: { lat: 56.9236, lng: 23.9711 },
        address: 'Lidosta RIX',
      },
      vehicleCount: 1,
    } as NotifiableRide['request'],
    updatedAt: new Date('2026-08-10T10:00:00.000Z'),
    ...overrides,
  };
}

function build(
  options: {
    language?: 'lv' | 'ru' | 'en';
    details?: NotifiableRide | undefined;
    smsThrows?: boolean;
    /** null = the driver has no recorded position. */
    position?: { lat: number; lng: number } | null;
    emitThrows?: boolean;
    /** Past `vehicleSchema`'s `.max(10)` on purpose — see the warn case. */
    plate?: string;
    /** The raw `display_name`; `smsDriverName` bounds it (#136). */
    driverName?: string;
    /**
     * Overrides `BASE_URL` for ONE case. The file's default stays the dev
     * origin `env.schema.spec.ts:106` deliberately documents — moving it would
     * make every other case here stop representing what developers run.
     */
    baseUrl?: string;
    /** The rider's stored Expo token; null = registered none (#17). */
    riderPushToken?: string | null;
    /** What the provider answers. Default: delivered. */
    pushResult?: PushDeliveryResult;
    pushThrows?: boolean;
    /** The ride's pickup PIN (#258); null = booked without one. */
    pickupPin?: string | null;
    rideByIdThrows?: boolean;
    /** Every leg's status in the ride's order (#22); a dispatcher's cancel is for no driver. */
    legStatuses?: RideStatus[];
    legStatusesThrow?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const sent: { phone: string; body: string }[] = [];
  const emitted: { event: string; payload: unknown }[] = [];
  const pushed: { token: string; message: PushMessage }[] = [];
  /** Every `setRiderPushToken` write, so a dead-token NULLing is observable. */
  const tokenWrites: (string | null)[] = [];

  const sms = {
    send: (phone: string, body: string) => {
      calls.push('sms.send');
      if (options.smsThrows) return Promise.reject(new Error('gateway down'));
      sent.push({ phone, body });
      return Promise.resolve();
    },
  } as unknown as SmsProvider;

  const repository = {
    riderContact: () => {
      calls.push('repo.riderContact');
      return Promise.resolve({
        phone: '+37127000001',
        language: options.language ?? 'lv',
      });
    },
    rideById: () => {
      calls.push('repo.rideById');
      if (options.rideByIdThrows) return Promise.reject(new Error('db down'));
      return Promise.resolve(
        'details' in options ? options.details : notifiable(),
      );
    },
    orderLegs: (orderId: string) => {
      calls.push(`repo.orderLegs(${orderId})`);
      if (options.legStatusesThrow) return Promise.reject(new Error('db down'));
      return Promise.resolve(
        (options.legStatuses ?? []).map((status) => ({
          status,
          cancelReasonCode:
            status === 'cancelled_by_dispatcher'
              ? 'dispatcher_no_driver_available'
              : null,
        })),
      );
    },
    pickupPin: () => {
      calls.push('repo.pickupPin');
      return Promise.resolve(options.pickupPin ?? null);
    },
    driverCard: (_driverId: string, vehicleId: string | null) => {
      calls.push(`repo.driverCard(${vehicleId})`);
      return Promise.resolve({
        name: options.driverName ?? 'Jānis Bērziņš',
        plate: options.plate ?? 'AB-1234',
      });
    },
    riderPushTarget: () => {
      calls.push('repo.riderPushTarget');
      return Promise.resolve({
        // `undefined` means "not specified" — the useful default is a rider
        // who HAS registered, since that is the path #17 exists for.
        pushToken:
          options.riderPushToken === undefined
            ? PUSH_TOKEN
            : options.riderPushToken,
        language: options.language ?? 'lv',
      });
    },
    setRiderPushToken: (_riderId: string, token: string | null) => {
      calls.push('repo.setRiderPushToken');
      tokenWrites.push(token);
      return Promise.resolve();
    },
  } as unknown as NotificationsRepository;

  const locations = {
    positionOf: () => {
      calls.push('locations.positionOf');
      const p =
        options.position === undefined
          ? { lat: PICKUP.lat + 0.01, lng: PICKUP.lng } // ~1.1 km north
          : options.position;
      return Promise.resolve(
        p ? { location: p, atMs: 1_800_000_000_000 } : null,
      );
    },
  } as unknown as DriverLocationStore;

  const realtime = {
    emitToDispatch: (_cityId: string, event: string, payload: unknown) => {
      calls.push(`realtime.emitToDispatch(${event})`);
      if (options.emitThrows) throw new Error('schema drift');
      emitted.push({ event, payload });
    },
  } as unknown as RealtimeService;

  const env = {
    PUBLIC_TRACKING_BASE_URL: options.baseUrl ?? BASE_URL,
    DEFAULT_CITY_ID: '00000000-0000-4000-8000-000000000001',
  } as Env;

  const push = {
    send: (token: string, message: PushMessage) => {
      calls.push('push.send');
      if (options.pushThrows) return Promise.reject(new Error('expo down'));
      pushed.push({ token, message });
      return Promise.resolve(options.pushResult ?? { ok: true });
    },
  } as unknown as PushProvider;

  return {
    service: new RideNotificationsService(
      sms,
      repository,
      locations,
      realtime,
      push,
      env,
    ),
    sent,
    calls,
    emitted,
    pushed,
    tokenWrites,
  };
}

describe('RideNotificationsService.onRideCreated', () => {
  it('phone booking → confirmation carries the /t/<token> link (expected — AC #1)', async () => {
    const { service, sent } = build();

    await service.onRideCreated([ride()]);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.phone).toBe('+37127000001');
    expect(sent[0]!.body).toContain(`${SMS_HOST}/t/${TOKEN}`);
    // LV takes the `/t/` path the real route already serves, and #136 spends
    // neither the 8 characters of `https://` nor the 8 of `?lang=`.
    expect(sent[0]!.body).not.toContain('?lang=');
    expect(sent[0]!.body).not.toContain('http');
  });

  it('non-LV rider gets the one-character language path, not a query (edge)', async () => {
    const { service, sent } = build({ language: 'ru' });

    await service.onRideCreated([ride()]);

    // `/r/` is a dispatch rewrite onto `/t/[token]?lang=ru`. It costs 0 extra
    // characters where `?lang=ru` cost 8, which is what puts RU inside the
    // 70-character segment (#136).
    expect(sent[0]!.body).toContain(`${SMS_HOST}/r/${TOKEN}`);
    expect(sent[0]!.body).not.toContain('?lang=');
    expect(sent[0]!.body).toContain('забронировано');
  });

  it('a three-car app order → one order text naming 3 cars, no link (expected — #22)', async () => {
    const { service, sent } = build();

    await service.onRideCreated(
      phoneOrder(3).map((car) => ({ ...car, bookingChannel: 'app' })),
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toBe(
      formatMessage('lv', 'sms.booking_confirmed_order', { count: 3 }),
    );
  });

  it("a three-car phone order → one text with each car's link on its own line (expected — #22)", async () => {
    const { service, sent } = build();

    await service.onRideCreated(phoneOrder(3));

    expect(sent.map((m) => m.body)).toEqual([
      [
        'Jūsu pasūtījums ir rezervēts. Taksometri: 3.',
        'localhost:3000/t/Order22carToken0',
        'localhost:3000/t/Order22carToken1',
        'localhost:3000/t/Order22carToken2',
      ].join('\n'),
    ]);
  });

  it('the largest phone order at the enforced host ceiling raises no multi-segment warn (edge — #22)', async () => {
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, sent } = build({
      baseUrl: `https://${'x'.repeat(TRACKING_LINK_HOST_MAX_CHARS)}`,
    });

    await service.onRideCreated(phoneOrder(MAX_ORDER_CARS));

    expect(sent).toHaveLength(1);
    // The length `SMS_ORDER_LINKS_MAX_SEGMENTS` is derived from.
    expect(sent[0]!.body).toHaveLength(194);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  it('app booking → plain confirmation, NO link (edge — SMS budget row)', async () => {
    const { service, sent } = build();

    await service.onRideCreated([ride({ bookingChannel: 'app' })]);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).not.toContain('/t/');
  });

  it('SMS provider down → resolves anyway and raises the alarm log (failure — AC #3)', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { service } = build({ smsThrows: true });

    await expect(service.onRideCreated([ride()])).resolves.toBeUndefined();

    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.notifications.sms_send_failed',
        rideId: RIDE_ID,
        kind: 'booking_confirmed',
      }),
    );
    logged.mockRestore();
  });

  it("SMS failure also lands on Dina's board as dispatch:sms_failed (expected — #18)", async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { service, emitted } = build({ smsThrows: true });

    await service.onRideCreated([ride()]);

    expect(emitted).toEqual([
      {
        event: 'dispatch:sms_failed',
        payload: {
          rideId: RIDE_ID,
          kind: 'booking_confirmed',
          at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) as unknown,
        },
      },
    ]);
    logged.mockRestore();
  });

  it('a delivered SMS emits no console alert (edge)', async () => {
    const { service, emitted } = build();

    await service.onRideCreated([ride()]);

    expect(emitted).toEqual([]);
  });

  it('a failed ALERT emit is logged, never thrown — the booking survives both failures (failure)', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service } = build({ smsThrows: true, emitThrows: true });

    await expect(service.onRideCreated([ride()])).resolves.toBeUndefined();

    expect(warned).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.notifications.sms_alert_emit_failed',
        rideId: RIDE_ID,
      }),
    );
    logged.mockRestore();
    warned.mockRestore();
  });
});

describe('RideNotificationsService.onStatus', () => {
  it('accepted + phone channel → driver_assigned with name, plate, ETA, link (expected — AC #1)', async () => {
    const { service, sent, calls } = build();

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(sent).toHaveLength(1);
    const body = sent[0]!.body;
    expect(body).toContain('Jānis'); // first name only, never the surname
    expect(body).not.toContain('Bērziņš');
    expect(body).toContain('AB-1234');
    expect(body).toMatch(/~\d+ min/); // a real estimate, not the '?' fallback
    expect(body).toContain(`${SMS_HOST}/t/${TOKEN}`);
    // The plate comes from the ride's STAMPED vehicle (#86), never the fleet.
    expect(calls).toContain(`repo.driverCard(${VEHICLE_ID})`);
  });

  it('accepted + app channel → NO driver_assigned SMS (edge — SMS budget row)', async () => {
    const { service, sent, calls } = build({
      details: notifiable({ bookingChannel: 'app' }),
    });

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(sent).toHaveLength(0);
    // WHERE the guard sits, not just that it fires: after the row read and
    // before `riderContact`, so an app ride costs no extra queries. Moving it
    // below `driverCard` keeps every `sent` assertion green and quietly adds
    // two reads per transition.
    expect(calls).toEqual(['repo.rideById']);
  });

  it('arrived + app channel → NO SMS, a PUSH instead (expected — AC #1, #17)', async () => {
    const { service, sent, pushed, calls } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'app' }),
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    // The segment #135 saved stays saved — the push replaces the SMS, it does
    // not join it.
    expect(sent).toHaveLength(0);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]!.token).toBe(PUSH_TOKEN);
    expect(pushed[0]!.message.body).toContain('AB-1234');
    // The tap has to land on THIS ride, so the id travels in `data`.
    expect(pushed[0]!.message.data).toEqual({
      kind: 'ride_arrived',
      rideId: RIDE_ID,
      orderId: ORDER_ID,
    });
    // Placement, still pinned — but the arrival case now legitimately reads
    // two more rows, because a push needs a token and a plate. It is the
    // SMS path's reads it must not do: no `riderContact` (no phone is
    // needed) and no `locations.positionOf` (no ETA in an arrival message).
    expect(calls).toEqual([
      'repo.rideById',
      'repo.riderPushTarget',
      `repo.driverCard(${VEHICLE_ID})`,
      'push.send',
    ]);
  });

  it('arrived + app channel + NO registered token → nothing at all, no throw (edge — #17)', async () => {
    // The ordinary state for a rider who declined the permission, or whose
    // app predates registration. Not an alarm, and not a reason to fall back
    // to the SMS — that would re-spend the segment on every un-registered
    // rider, which is most of them on day one.
    const { service, sent, pushed, calls } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'app' }),
      riderPushToken: null,
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    expect(sent).toHaveLength(0);
    expect(pushed).toHaveLength(0);
    // Stops at the token read — no plate lookup for a push that cannot go.
    expect(calls).toEqual(['repo.rideById', 'repo.riderPushTarget']);
  });

  it('a dead device NULLs the stored token, so the next arrival skips early (edge — #17)', async () => {
    const { service, tokenWrites } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'app' }),
      pushResult: { ok: false, reason: 'device_not_registered' },
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    expect(tokenWrites).toEqual([null]);
  });

  it('a transient push failure leaves the token alone (edge — #17)', async () => {
    // `provider_error` is everything transient AND everything unrecognised
    // (the seam's own words). Forgetting a good token on an Expo 500 would
    // silently unsubscribe a rider from every future arrival.
    const { service, pushed, tokenWrites } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'app' }),
      pushResult: { ok: false, reason: 'provider_error' },
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    // Asserted first, and not decoration: without it this case is green on
    // code that never pushes at all, since "no send" also writes no token.
    expect(pushed).toHaveLength(1);
    expect(tokenWrites).toEqual([]);
  });

  it('a THROWING push provider never reaches the caller (failure — #17)', async () => {
    // `emitStatus` fires this path detached (`void this.notifications...`),
    // so a rejection here would be an unhandled rejection, which crashes the
    // process under Node's default. The arrival transition itself has already
    // committed and must not be affected either way.
    const { service, sent, calls } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'app' }),
      pushThrows: true,
    });

    await expect(
      service.onStatus(transitioned('arrived'), 'arriving'),
    ).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
    // Same reason as the case above: a `resolves` assertion is satisfied by
    // code that does nothing. This pins that the throw was actually reached.
    expect(calls).toContain('push.send');
  });

  it('arrived + phone channel → driver_arrived SMS, unchanged (expected — AC #2)', async () => {
    const { service, sent } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'phone' }),
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain('AB-1234');
    // The arrival template carries no link — only the two LINKED ones do.
    expect(sent[0]!.body).not.toContain('/t/');
  });

  it('arrived + phone channel + pickup PIN → the PIN arrival SMS (expected — #258)', async () => {
    const { service, sent } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'phone' }),
      pickupPin: '0042',
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toBe('Jūsu taksometrs (AB-1234) ir klāt. PIN: 0042');
  });

  it('arrived + phone channel, no PIN → the plain arrival text (regression — #258)', async () => {
    const { service, sent } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'phone' }),
      pickupPin: null,
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    expect(sent[0]!.body).toBe('Jūsu taksometrs (AB-1234) ir klāt.');
  });

  it('arrived + app channel with a PIN → no SMS and no PIN read (edge — #135 holds)', async () => {
    const { service, sent, calls } = build({
      details: notifiable({ status: 'arrived', bookingChannel: 'app' }),
      pickupPin: '0042',
    });

    await service.onStatus(transitioned('arrived'), 'arriving');

    expect(sent).toHaveLength(0);
    expect(calls).not.toContain('repo.pickupPin');
  });

  it('any other transition is a no-op — not even a repository read (edge)', async () => {
    const { service, sent, calls } = build();

    await service.onStatus(transitioned('arriving'), 'accepted');
    await service.onStatus(transitioned('completed'), 'in_progress');
    await service.onStatus(transitioned('cancelled_by_rider'), 'accepted');

    expect(sent).toHaveLength(0);
    expect(calls).toEqual([]);
  });

  it("driver with no recorded position → '?' ETA, never a fabricated number (edge)", async () => {
    const { service, sent } = build({ position: null });

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(sent[0]!.body).toContain('~? min');
  });

  it('SMS provider down mid-lifecycle → resolves and logs, ride unharmed (failure — AC #3)', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { service } = build({ smsThrows: true });

    await expect(
      service.onStatus(transitioned('arrived'), 'arriving'),
    ).resolves.toBeUndefined();

    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.notifications.sms_send_failed',
        kind: 'driver_arrived',
      }),
    );
    logged.mockRestore();
  });

  it('a driver 60 km out renders ~99 min, not ~144 (edge — the #136 ETA clamp)', async () => {
    // 0.54 degrees of latitude is ~60 km; at 417 m/min that is 144 minutes,
    // which is three digits of a 70-character budget AND a dispatch bug.
    const { service, sent } = build({
      position: { lat: PICKUP.lat + 0.54, lng: PICKUP.lng },
    });

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(sent[0]!.body).toContain('~99 min');
    expect(sent[0]!.body).not.toContain('~144');
  });

  it('a name over 10 characters renders as an initial (edge — the #136 name bound)', async () => {
    const { service, sent } = build({ driverName: 'Konstantīns Ozoliņš' });

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(sent[0]!.body).toContain('Šoferis K.,');
    expect(sent[0]!.body).not.toContain('Konstantīn');
  });

  it('a body over one segment warns and STILL sends (failure — the assertion must not gate)', async () => {
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    // `vehicleSchema` bounds a real plate at 10; this is past it on purpose,
    // because the warn exists to catch exactly the case where a bound the
    // budget assumes has stopped holding.
    const { service, sent } = build({ plate: 'X'.repeat(80) });

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(warned).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.notifications.sms_multi_segment',
        rideId: RIDE_ID,
        kind: 'driver_assigned',
        segments: expect.any(Number) as unknown,
      }),
    );
    // The point of the case: the rider still got their message.
    expect(sent).toHaveLength(1);
    warned.mockRestore();
  });

  it('a normal body emits no multi-segment warn (expected)', async () => {
    // A SAMPLE, not the bound — `Jānis` (5) and `AB-1234` (7) against a
    // 14-character dev host render 65 characters, nine inside the ceiling.
    // The at-the-bound case is the next one; the exhaustive proof over all
    // inputs is `packages/shared/tests/sms-budget.test.ts`.
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, sent } = build({ language: 'ru' });

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(sent).toHaveLength(1);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  it('holds at the ENFORCED host ceiling with every term maxed (edge)', async () => {
    // WHY THIS CASE EXISTS (PR #245 F5). The one-segment guarantee is
    // unconditional in prose but the host bound is enforced only under
    // `NODE_ENV === 'production'`; this file's `BASE_URL` is the dev default,
    // a 14-character host — FOUR over the ceiling the derivation assumes. At
    // that host the guarantee is genuinely false: `reproduced` in the review,
    // LV 73 / RU 74 characters, 2 segments each, with no pathological input at
    // all (a 10-character name and an 8-character plate already tip RU).
    //
    // So the case above could not be the at-the-bound test it was named for.
    // This one overrides the host to the value production actually permits and
    // maxes every other term: name at `SMS_DRIVER_NAME_MAX_CHARS` (10 — one
    // more and `smsDriverName` abbreviates to `<initial>.`, which is SHORTER),
    // plate at `vehicleSchema`'s `.max(10)`, and a driver ~111 km north so
    // `estimateEtaMinutes` overshoots and the send path clamps the display to
    // `SMS_ETA_MAX_DISPLAY_MINUTES`. RU is the binding language.
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, sent } = build({
      language: 'ru',
      baseUrl: `https://${'x'.repeat(TRACKING_LINK_HOST_MAX_CHARS)}`,
      driverName: 'A'.repeat(SMS_DRIVER_NAME_MAX_CHARS),
      plate: 'A'.repeat(10),
      position: { lat: PICKUP.lat + 1, lng: PICKUP.lng },
    });

    await service.onStatus(transitioned('accepted'), 'offered');

    expect(sent).toHaveLength(1);
    const body = sent[0]!.body;
    // The clamp fired — otherwise the ETA term is not at its bound and this
    // case is another sample.
    expect(body).toContain(`${SMS_ETA_MAX_DISPLAY_MINUTES}`);
    // 70 is the UCS-2 single-segment ceiling, and the RU row has zero spare at
    // it by construction. Pinning the LENGTH and not just the warn's absence
    // means widening the host budget reddens here rather than sliding.
    expect(body).toHaveLength(70);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });
});

describe("RideNotificationsService.onStatus — a driver's cancel (#326)", () => {
  const cancelled = transitioned('cancelled_by_driver');
  const byApp = notifiable({
    status: 'cancelled_by_driver',
    bookingChannel: 'app',
  });

  it.each([
    [
      'lv',
      'driver_vehicle_problem',
      'Šoferis atcēla braucienu',
      'Iemesls: Problēma ar auto',
    ],
    // «Cits» shows its label: the driver's own text never leaves the api here.
    [
      'ru',
      'driver_other',
      'Водитель отменил поездку',
      'Причина: Другая причина',
    ],
  ] as const)(
    'pushes the reason to an app rider in their language — %s (expected)',
    async (language, code, title, body) => {
      const { service, sent, pushed } = build({ language, details: byApp });

      await service.onStatus(cancelled, 'accepted', code);

      expect(pushed).toEqual([
        {
          token: PUSH_TOKEN,
          message: {
            title,
            body,
            data: {
              kind: 'ride_cancelled',
              rideId: RIDE_ID,
              orderId: ORDER_ID,
            },
          },
        },
      ]);
      expect(sent).toHaveLength(0);
    },
  );

  it('says the ride was cancelled when no driver was found (expected)', async () => {
    const { service, pushed } = build({
      language: 'lv',
      details: { ...byApp, status: 'cancelled_by_system' },
    });

    await service.onStatus(
      transitioned('cancelled_by_system'),
      'requested',
      'system_no_driver_found',
    );

    expect(pushed.map((p) => p.message)).toEqual([
      {
        title: 'Brauciens ir atcelts',
        body: 'Iemesls: Šoferis netika atrasts',
        data: { kind: 'ride_cancelled', rideId: RIDE_ID, orderId: ORDER_ID },
      },
    ]);
  });

  describe('a car of a three-car order with no driver found (#22)', () => {
    const orderLeg = {
      ...byApp,
      status: 'cancelled_by_system',
      request: { ...byApp.request, vehicleCount: 3 },
    } satisfies NotifiableRide;

    it('says how many cars are missing while the others still come (expected)', async () => {
      const { service, pushed, calls } = build({
        language: 'lv',
        details: orderLeg,
        // Unequal counts (2 missing, 1 driving, 0 waiting): only the missing
        // count reads 2.
        legStatuses: ['cancelled_by_system', 'cancelled_by_system', 'accepted'],
      });
      const cancelledLeg = transitioned('cancelled_by_system');

      await service.onStatus(
        cancelledLeg,
        'requested',
        'system_no_driver_found',
      );

      expect(calls).toContain(`repo.orderLegs(${cancelledLeg.orderId})`);
      expect(pushed.map((p) => p.message)).toEqual([
        {
          title: formatMessage('lv', 'push.rider_order_cars_missing_title'),
          body: formatMessage('lv', 'push.rider_order_cars_missing_body', {
            count: 2,
          }),
          data: { kind: 'ride_cancelled', rideId: RIDE_ID, orderId: ORDER_ID },
        },
      ]);
    });

    it("counts Dina's no-driver cancel as a missing car too (edge)", async () => {
      const { service, pushed } = build({
        language: 'lv',
        details: { ...orderLeg, status: 'cancelled_by_dispatcher' },
        // 1 missing, 2 driving, 0 waiting.
        legStatuses: ['cancelled_by_dispatcher', 'accepted', 'arriving'],
      });

      await service.onStatus(
        transitioned('cancelled_by_dispatcher'),
        'requested',
        'dispatcher_no_driver_available',
      );

      expect(pushed.map((p) => p.message)).toEqual([
        {
          title: formatMessage('lv', 'push.rider_order_cars_missing_title'),
          body: formatMessage('lv', 'push.rider_order_cars_missing_body', {
            count: 1,
          }),
          data: { kind: 'ride_cancelled', rideId: RIDE_ID, orderId: ORDER_ID },
        },
      ]);
    });

    // No driver at all: the cars time out in one sweeper pass, so the first
    // cancel sees its siblings waiting and the last sees them all cancelled,
    // which has its own title. A completed car is not on its way either.
    it.each([
      [
        1,
        ['cancelled_by_system', 'requested', 'requested'],
        'Ne visi auto ir atrasti',
      ],
      [
        3,
        ['cancelled_by_system', 'cancelled_by_system', 'cancelled_by_system'],
        'Neviens auto nav atrasts',
      ],
      [
        1,
        ['completed', 'requested', 'cancelled_by_system'],
        'Ne visi auto ir atrasti',
      ],
    ] satisfies [number, RideStatus[], string][])(
      'says %i missing and to book separately when no car is still coming — %j (edge — #22)',
      async (count, legStatuses, title) => {
        const { service, pushed } = build({
          language: 'lv',
          details: orderLeg,
          legStatuses,
        });

        await service.onStatus(
          transitioned('cancelled_by_system'),
          'requested',
          'system_no_driver_found',
        );

        expect(pushed.map((p) => p.message)).toEqual([
          {
            title,
            body: `Trūkst auto: ${count}. Varat pasūtīt atsevišķi.`,
            data: {
              kind: 'ride_cancelled',
              rideId: RIDE_ID,
              orderId: ORDER_ID,
            },
          },
        ]);
      },
    );
  });

  describe('a phone booking, texted instead (Linards, 2 Jan)', () => {
    const byPhone = notifiable({ status: 'cancelled_by_driver' });

    it.each([
      [
        'lv',
        'driver_vehicle_problem',
        'Šoferis atcēla braucienu (AB-1234). Iemesls: Problēma ar auto. Varat pasūtīt vēlreiz.',
      ],
      // «Cits» shows its label: the driver's own text never leaves the api here.
      [
        'ru',
        'driver_other',
        'Водитель отменил поездку (AB-1234). Причина: Другая причина. Можно заказать снова.',
      ],
      [
        'en',
        'driver_rider_no_show',
        'The driver cancelled your ride (AB-1234). Reason: Rider did not show up. You can book again.',
      ],
    ] as const)(
      'texts the caller the plate and the reason, and pushes nothing — %s (expected)',
      async (language, code, body) => {
        const { service, sent, pushed, calls } = build({
          language,
          details: byPhone,
        });

        await service.onStatus(cancelled, 'accepted', code);

        expect(sent).toEqual([{ phone: '+37127000001', body }]);
        expect(pushed).toEqual([]);
        expect(calls).toEqual([
          'repo.rideById',
          'repo.riderContact',
          `repo.driverCard(${VEHICLE_ID})`,
          'sms.send',
        ]);
      },
    );

    it('logs the send as driver_cancelled, which the SMS spend figure reads (expected)', async () => {
      const logged = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const { service } = build({ details: byPhone });

      await service.onStatus(cancelled, 'accepted', 'driver_vehicle_problem');

      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'ride.notifications.sms_sent',
          kind: 'driver_cancelled',
          channel: 'phone',
        }),
      );
      logged.mockRestore();
    });

    // A ride with no car on it stands in for every case where the plate cannot
    // be read.
    it("writes a plain '-' for a plate it cannot read, so the EN text stays one part (edge)", async () => {
      const { service, sent } = build({
        language: 'en',
        details: { ...byPhone, driverId: null, vehicleId: null },
      });

      await service.onStatus(cancelled, 'accepted', 'driver_rider_no_show');

      expect(sent).toEqual([
        {
          phone: '+37127000001',
          body: 'The driver cancelled your ride (-). Reason: Rider did not show up. You can book again.',
        },
      ]);
      expect(smsSegments(sent[0]!.body)).toBe(1);
    });

    // A rider's code never reaches here today (`reasonShownToRider` drops it);
    // it is passed anyway, so the test reads `phoneCancelKind` itself.
    it.each([
      ['cancelled_by_rider', 'rider_changed_plans'],
      ['cancelled_by_dispatcher', 'dispatcher_no_driver_available'],
      ['cancelled_by_system', 'system_no_driver_found'],
    ] as const)(
      'sends no driver-cancel text when a one-car phone ride ends %s (edge)',
      async (status, code) => {
        const { service, sent } = build({ details: notifiable({ status }) });

        await service.onStatus(transitioned(status), 'accepted', code);

        expect(sent).toEqual([]);
      },
    );

    it('names one car of a three-car order by its plate, with no count (edge)', async () => {
      const { service, sent, pushed, calls } = build({
        details: {
          ...byPhone,
          request: { ...byPhone.request, vehicleCount: 3 },
        },
      });

      await service.onStatus(cancelled, 'accepted', 'driver_safety_concern');

      expect(sent).toEqual([
        {
          phone: '+37127000001',
          body: 'Šoferis atcēla auto AB-1234. Iemesls: Drošības apsvērumi. Varat pasūtīt vēlreiz.',
        },
      ]);
      expect(pushed).toEqual([]);
      expect(calls).not.toContain(`repo.orderLegs(${ORDER_ID})`);
    });

    it('bills the longest body within its two parts, with no multi-segment warn (edge)', async () => {
      const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { service, sent } = build({
        language: 'ru',
        details: byPhone,
        plate: 'A'.repeat(10), // `vehicleSchema.plate`'s `.max(10)`
      });

      await service.onStatus(cancelled, 'accepted', 'driver_safety_concern');

      expect(sent[0]?.body).toHaveLength(95);
      expect(warned).not.toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'ride.notifications.sms_multi_segment',
        }),
      );
      warned.mockRestore();
    });

    it('when the SMS provider throws it resolves and alerts the dispatcher to the lost text (failure)', async () => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { service, emitted } = build({ details: byPhone, smsThrows: true });

      await expect(
        service.onStatus(cancelled, 'accepted', 'driver_vehicle_problem'),
      ).resolves.toBeUndefined();

      expect(emitted).toEqual([
        {
          event: 'dispatch:sms_failed',
          payload: {
            rideId: RIDE_ID,
            kind: 'driver_cancelled',
            at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) as unknown,
          },
        },
      ]);
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'ride.notifications.sms_send_failed',
          kind: 'driver_cancelled',
          reason: 'gateway down',
        }),
      );
      // A lost text is the SMS alarm, not the lost-push log.
      expect(warned).not.toHaveBeenCalled();
      logged.mockRestore();
      warned.mockRestore();
    });
  });

  it.each([
    ['the ride read fails', { rideByIdThrows: true }, 'db down'],
    ['the push provider throws', { pushThrows: true }, 'expo down'],
  ])(
    'when %s it logs a lost push and raises no SMS alarm (failure)',
    async (_case, failure, reason) => {
      const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { service, emitted } = build({ details: byApp, ...failure });

      await expect(
        service.onStatus(cancelled, 'accepted', 'driver_other'),
      ).resolves.toBeUndefined();

      expect(warned).toHaveBeenCalledTimes(1);
      expect(warned).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'ride.notifications.push_failed',
          rideId: RIDE_ID,
          kind: 'ride_cancelled',
          reason,
        }),
      );
      // `dispatch:sms_failed` would tell the dispatcher an SMS was lost.
      expect(emitted).toEqual([]);
      warned.mockRestore();
    },
  );
});

describe('RideNotificationsService.onStatus — a phone order short of a car (#22)', () => {
  const noDriver = transitioned('cancelled_by_dispatcher');
  const phoneLeg = notifiable({
    status: 'cancelled_by_dispatcher',
    driverId: null,
    vehicleId: null,
    request: { ...notifiable().request, vehicleCount: 3 },
  });
  const legStatuses: RideStatus[] = [
    'completed',
    'cancelled_by_dispatcher',
    'requested',
  ];

  it('texts the caller to rebook when no other car has a driver, and pushes nothing (expected)', async () => {
    const { service, sent, pushed, calls } = build({
      details: phoneLeg,
      legStatuses,
    });

    await service.onStatus(
      noDriver,
      'requested',
      'dispatcher_no_driver_available',
    );

    expect(calls).toContain(`repo.orderLegs(${ORDER_ID})`);
    expect(sent).toEqual([
      {
        phone: '+37127000001',
        body: 'Jūsu pasūtījumā trūkst auto: 1. Varat pasūtīt atsevišķi.',
      },
    ]);
    expect(pushed).toEqual([]);
  });

  it('a one-car phone ride with no driver gets no text and no push (edge)', async () => {
    const { service, sent, pushed, calls } = build({
      details: {
        ...phoneLeg,
        request: { ...phoneLeg.request, vehicleCount: 1 },
      },
      legStatuses: ['cancelled_by_dispatcher'],
    });

    await service.onStatus(
      noDriver,
      'requested',
      'dispatcher_no_driver_available',
    );

    expect(sent).toEqual([]);
    expect(pushed).toEqual([]);
    expect(calls).toEqual(['repo.rideById']);
  });

  it.each([
    ['the SMS provider throws', { smsThrows: true }, 'gateway down'],
    ["the order's read fails", { legStatusesThrow: true }, 'db down'],
  ])(
    'when %s it resolves and alerts the dispatcher to the lost text (failure)',
    async (_case, failure, reason) => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const { service, emitted } = build({
        details: phoneLeg,
        legStatuses,
        ...failure,
      });

      await expect(
        service.onStatus(
          noDriver,
          'requested',
          'dispatcher_no_driver_available',
        ),
      ).resolves.toBeUndefined();

      expect(emitted).toEqual([
        {
          event: 'dispatch:sms_failed',
          payload: {
            rideId: RIDE_ID,
            kind: 'car_missing',
            at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) as unknown,
          },
        },
      ]);
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'ride.notifications.sms_send_failed',
          kind: 'car_missing',
          reason,
        }),
      );
      logged.mockRestore();
    },
  );
});
