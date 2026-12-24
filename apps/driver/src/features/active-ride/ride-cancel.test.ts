import {
  driverRideSchema,
  type DriverRide,
  type RideCancel,
  type RideStatus,
  type RideStatusEvent,
} from '@taxi/shared';
import {
  decide,
  initialActiveRide,
  type ActiveRideDecision,
  type ActiveRideEvent,
  type ActiveRideState,
} from './active-ride-state';

/** The driver's own cancel (#322), through the reducer the app runs. */

const RIDE_A = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const RIDE_B = '8d7c6b5a-4938-4271-8615-4a3b2c1d0e9f';
const ORDER = '11111111-2222-4333-8444-555555555555';
const RIDER = '99999999-8888-4777-8666-555555555555';
const ME = 'd0000000-0000-4000-8000-000000000001';
const AT = '2026-09-04T10:00:00.000Z';
const REASON: RideCancel = {
  reasonCode: 'driver_vehicle_problem',
  reasonText: null,
};

const ride = (status: RideStatus, id = RIDE_A): DriverRide =>
  driverRideSchema.parse({
    id,
    orderId: ORDER,
    status,
    riderId: RIDER,
    driverId: ME,
    paymentMethod: 'card',
    request: {
      riderId: RIDER,
      pickup: { location: { lat: 56.95, lng: 24.11 }, address: 'Brīvības 1' },
      destination: { location: { lat: 56.97, lng: 24.18 }, address: 'Teika' },
      paymentMethod: 'card',
    },
    quote: null,
    createdAt: AT,
    updatedAt: AT,
    rider: { displayName: 'Anna', phone: '+37120000003' },
  });

/** Every event in order; the last state and all the effects on the way. */
const play = (
  from: ActiveRideState,
  ...events: ActiveRideEvent[]
): ActiveRideDecision =>
  events.reduce<ActiveRideDecision>(
    (sofar, event) => {
      const next = decide(sofar.state, event);
      return {
        state: next.state,
        effects: [...sofar.effects, ...next.effects],
      };
    },
    { state: from, effects: [] },
  );

const loaded = (status: RideStatus, id = RIDE_A): ActiveRideEvent => ({
  type: 'loaded',
  ride: ride(status, id),
});
const socket = (
  status: RideStatus,
  reason: string | null = null,
): ActiveRideEvent => ({
  type: 'status',
  event: {
    rideId: RIDE_A,
    orderId: ORDER,
    status,
    previousStatus: 'accepted',
    reason,
    at: AT,
  } satisfies RideStatusEvent,
});
const assigned = (rideId: string): ActiveRideEvent => ({
  type: 'assigned',
  event: {
    rideId,
    driverId: ME,
    source: 'auto_match',
    dispatcherId: null,
    at: AT,
  },
  myDriverId: ME,
});
const reachability = (unreachable: boolean): ActiveRideEvent => ({
  type: 'reachability',
  unreachable,
});
const press: ActiveRideEvent = { type: 'cancel_pressed' };
const close: ActiveRideEvent = { type: 'cancel_closed' };
const confirm: ActiveRideEvent = { type: 'cancel_confirmed', reason: REASON };
const done: ActiveRideEvent = { type: 'cancel_done', rideId: RIDE_A };
const failed: ActiveRideEvent = { type: 'cancel_failed', rideId: RIDE_A };

const showing = (status: RideStatus = 'accepted') =>
  play(initialActiveRide, { type: 'open', rideId: RIDE_A }, loaded(status))
    .state;
const choosing = () => play(showing(), press).state;
const sending = () => play(choosing(), confirm).state;
const checking = () => play(sending(), failed).state;

const RELEASED = { type: 'announce', key: 'driver.ride.released' };
const OWN = { type: 'announce', key: 'driver.ride.cancelled_by_driver' };
const POST = { type: 'post_cancel', rideId: RIDE_A, reason: REASON };
const FETCH = { type: 'fetch_ride', rideId: RIDE_A };

describe('the driver’s cancel — choosing (#322)', () => {
  it.each(['accepted', 'arriving', 'arrived'] as const)(
    'at %s the press opens the choice and sends nothing (expected)',
    (status) => {
      const next = play(showing(status), press);
      expect(next.state.cancel).toBe('choosing');
      expect(next.effects).toEqual([]);
    },
  );

  it.each([
    ['the passenger is aboard', () => showing('in_progress')],
    [
      'a step is in flight',
      () => play(showing(), { type: 'step_pressed' }).state,
    ],
    ['offline', () => play(showing(), reachability(true)).state],
  ])('while %s the press does nothing (failure)', (_when, from) => {
    const before = from();
    expect(play(before, press)).toEqual({ state: before, effects: [] });
  });

  it('a double confirm posts once, with the ride and the reason (edge)', () => {
    expect(play(choosing(), confirm, confirm).effects).toEqual([POST]);
  });

  it('a confirm while offline posts nothing (failure)', () => {
    expect(play(choosing(), reachability(true), confirm).effects).toEqual([]);
  });

  it.each([
    ['choosing', choosing],
    ['sending', sending],
    ['checking', checking],
  ])('no ride step starts while %s (edge)', (phase, from) => {
    expect(from().cancel).toBe(phase);
    expect(play(from(), { type: 'step_pressed' }).effects).toEqual([]);
  });

  it('going back leaves the ride as it was; once sent it is ignored (edge)', () => {
    expect(play(choosing(), close)).toEqual({ state: showing(), effects: [] });
    expect(play(sending(), close)).toEqual({ state: sending(), effects: [] });
  });

  it.each([
    [
      'the rider cancelled',
      socket('cancelled_by_rider', 'changed plans'),
      {
        cancel: null,
        errorCode: null,
        ended: { kind: 'cancelled', reason: 'changed plans' },
      },
      [
        {
          type: 'announce',
          key: 'driver.ride.cancelled',
          reason: 'changed plans',
        },
      ],
    ],
    [
      'the dispatcher took the ride back',
      socket('requested'),
      { cancel: null, errorCode: null, ended: { kind: 'released' } },
      [RELEASED],
    ],
    [
      'the ride started',
      socket('in_progress'),
      { cancel: null, errorCode: 'ride_not_cancellable', ended: null },
      [],
    ],
  ])(
    '%s while choosing: the choice closes and a late confirm sends nothing (edge)',
    (_what, event, state, effects) => {
      const next = play(choosing(), event);
      expect(next.state).toMatchObject(state);
      expect(next.effects).toEqual(effects);
      expect(play(next.state, confirm).effects).toEqual([]);
    },
  );
});

describe('the driver’s cancel — the answer (#322)', () => {
  const TEXT = 'mana riepa ir tukša';
  const event = socket('cancelled_by_driver', TEXT);

  it.each([
    ['REST then socket', [done, event]],
    ['socket then REST', [event, done]],
  ])(
    '%s: ended and announced once, the free text kept nowhere (expected)',
    (_order, events) => {
      const next = play(sending(), ...events);
      expect(next.state).toMatchObject({
        cancel: null,
        ride: { status: 'cancelled_by_driver' },
        ended: { kind: 'cancelled', reason: null },
      });
      expect(next.effects).toEqual([OWN]);
      expect(JSON.stringify(next)).not.toContain(TEXT);
    },
  );

  it.each([
    [
      'shows it cancelled',
      loaded('cancelled_by_driver'),
      { cancel: null, errorCode: null, ended: { kind: 'cancelled' } },
      [OWN],
    ],
    [
      'shows the ride still accepted',
      loaded('accepted'),
      { cancel: 'failed', errorCode: null, ended: null },
      [],
    ],
    [
      'fails too',
      { type: 'load_failed', code: 'offline' },
      { cancel: 'failed', errorCode: null, ended: null },
      [],
    ],
    [
      'shows the ride under way',
      loaded('in_progress'),
      { cancel: null, errorCode: 'ride_not_cancellable', ended: null },
      [],
    ],
    [
      'finds the ride gone',
      { type: 'load_failed', code: 'ride_not_found' },
      { cancel: null, errorCode: null, ended: { kind: 'released' } },
      [RELEASED],
    ],
  ] as [string, ActiveRideEvent, object, object[]][])(
    'a failed cancel says nothing until one read answers, which %s (failure)',
    (_what, answer, state, effects) => {
      const check = play(sending(), failed);
      expect(check.state).toMatchObject({ cancel: 'checking', ended: null });
      expect(check.effects).toEqual([FETCH]);

      const next = play(check.state, answer);
      expect(next.state).toMatchObject(state);
      expect(next.effects).toEqual(effects);
      // Only a cancel that failed can be sent again.
      expect(play(next.state, confirm).effects).toEqual(
        next.state.cancel === 'failed' ? [POST] : [],
      );
    },
  );

  it.each([
    ['an older read at arriving', loaded('arriving')],
    ['a read that fails', { type: 'load_failed', code: 'ride_not_found' }],
  ] as [string, ActiveRideEvent][])(
    '%s cannot bring a cancelled ride back (edge)',
    (_what, late) => {
      const over = play(sending(), done).state;
      expect(play(over, late)).toEqual({ state: over, effects: [] });
    },
  );

  it.each([
    ['still loading', []],
    ['on screen', [loaded('accepted', RIDE_B)]],
    ['itself being cancelled', [loaded('accepted', RIDE_B), press, confirm]],
  ] as [string, ActiveRideEvent[]][])(
    'a late answer for ride A leaves the next ride alone, %s (edge)',
    (_stage, events) => {
      const next = play(sending(), assigned(RIDE_B), ...events).state;
      expect(next.rideId).toBe(RIDE_B);
      expect(play(next, done)).toEqual({ state: next, effects: [] });
      expect(play(next, failed)).toEqual({ state: next, effects: [] });
    },
  );

  it('a late answer changes nothing once the same ride ended and was opened again (edge)', () => {
    const again = play(
      sending(),
      socket('requested'),
      assigned(RIDE_A),
      loaded('accepted'),
    ).state;
    expect(again).toMatchObject({ rideId: RIDE_A, cancel: null, ended: null });
    for (const now of [again, play(again, press).state]) {
      expect(play(now, done)).toEqual({ state: now, effects: [] });
      expect(play(now, failed)).toEqual({ state: now, effects: [] });
    }
  });
});

describe('the driver’s cancel — what it survives (#322)', () => {
  it.each([
    ['open', { type: 'open', rideId: RIDE_B }],
    ['assigned', assigned(RIDE_B)],
    ['dismissed', { type: 'dismissed' }],
  ] as [string, ActiveRideEvent][])(
    'offline is still known after %s (edge)',
    (_type, event) => {
      const next = play(showing(), reachability(true), event).state;
      expect(next.rideId).not.toBe(RIDE_A);
      expect(next.unreachable).toBe(true);
    },
  );

  it('a read during the cancel does not end the wait for its answer (edge)', () => {
    expect(play(sending(), loaded('accepted')).state.cancel).toBe('sending');
  });
});
