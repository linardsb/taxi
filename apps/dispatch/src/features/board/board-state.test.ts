import { DRIVER_LOCATION_TTL_SECONDS } from '@taxi/shared';
import type {
  DispatchBoardEvent,
  DispatchUnclaimedEvent,
} from '@taxi/shared';
import { describe, expect, it } from 'vitest';
import {
  acknowledgeAlert,
  ALERTS_CAP,
  applyDriverLocation,
  applyFrame,
  driverFreshness,
  emptyBoard,
  isPanelStale,
  isStale,
  OFFLINE_AFTER_FAILURES,
  PANEL_STALE_MS,
  pillFrom,
  POLL_MS,
  pushOfflineAlert,
  pushSmsFailedAlert,
  pushUnclaimedAlert,
  SERVER_OFFSET_STEP_MS,
  STALE_MS,
} from './board-state';

const CITY = '00000000-0000-4000-8000-000000000001';
const RIDE = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const AT = '2026-08-15T12:00:00.000Z';
const NOW = Date.parse(AT);

const frame = (over: Partial<DispatchBoardEvent> = {}): DispatchBoardEvent => ({
  cityId: CITY,
  at: AT,
  rides: [],
  orders: [],
  zones: [],
  drivers: [
    {
      driverId: DRIVER,
      name: 'Jānis',
      phone: '+37129999001',
      location: { lat: 56.95, lng: 24.11 },
      lastSeenAt: AT,
      zoneName: 'Centrs',
      status: 'online',
    },
  ],
  ...over,
});

const unclaimed = (
  over: Partial<DispatchUnclaimedEvent> = {},
): DispatchUnclaimedEvent => ({
  rideId: RIDE,
  pickup: { location: { lat: 56.95, lng: 24.11 }, address: 'Brīvības 1' },
  requestedAt: AT,
  unclaimedSeconds: 90,
  offerAttempts: 2,
  ...over,
});

describe('applyFrame / applyDriverLocation', () => {
  it('replaces the frame wholesale and stamps receipt time (expected)', () => {
    const withOld = applyFrame(emptyBoard(), frame(), NOW - 10_000, 'socket');
    const next = applyFrame(withOld, frame({ drivers: [] }), NOW, 'socket');
    expect(next.frame?.drivers).toEqual([]); // nothing merged, nothing kept
    expect(next.lastFrameAtMs).toBe(NOW);
  });

  it('ignores a frame the server stamped BEFORE the one on screen (edge)', () => {
    // Reconnect: the socket cadence delivers t+2s while a REST snapshot built
    // at t+0 is still in flight on a cold api. Applying the late arrival would
    // put a 3-second-old ride set on screen and stamp it as received now —
    // silent staleness under a green «Tiešraide».
    const fresh = applyFrame(
      emptyBoard(),
      frame({ at: '2026-08-15T12:00:02.000Z', rides: [] }),
      NOW + 2_000,
      'socket',
    );
    const late = applyFrame(
      fresh,
      frame({ at: AT, drivers: [] }), // built at t+0, arrives at t+3
      NOW + 3_000,
      'snapshot', // it IS the REST body this race is about
    );
    expect(late).toBe(fresh); // untouched, and receipt time NOT re-stamped
    expect(late.lastFrameAtMs).toBe(NOW + 2_000);
  });

  it('still refreshes receipt time for a re-delivered identical frame (edge)', () => {
    // Strict `<`: an equal `at` is the same frame arriving twice, and the pill
    // must not go stale just because the server had nothing new to say.
    const first = applyFrame(emptyBoard(), frame(), NOW, 'socket');
    const again = applyFrame(first, frame(), NOW + 1_500, 'socket');
    expect(again.lastFrameAtMs).toBe(NOW + 1_500);
  });

  it('never lets a HYDRATED frame reject live frames (failure)', () => {
    // A stored frame's `at` can sit arbitrarily far in the future — a clock
    // step, a restored profile, the same origin pointed at another
    // environment. Treating it as an ordering baseline would reject every
    // subsequent frame forever and pin the pill at «Atjaunojas…», which,
    // unlike the bug above, does not self-heal.
    const hydrated = {
      ...emptyBoard(),
      frame: frame({ at: '2099-01-01T00:00:00.000Z' }),
    };
    expect(hydrated.lastFrameAtMs).toBe(null); // that's what marks it hydrated

    const live = applyFrame(
      hydrated,
      frame({ at: AT, drivers: [] }),
      NOW,
      'socket',
    );

    expect(live.frame?.at).toBe(AT);
    expect(live.lastFrameAtMs).toBe(NOW);
  });

  it('patches a known driver position between frames (expected)', () => {
    const state = applyFrame(emptyBoard(), frame(), NOW, 'socket');
    const next = applyDriverLocation(state, {
      driverId: DRIVER,
      location: { lat: 57.0, lng: 24.2 },
      at: '2026-08-15T12:00:01.000Z',
    });
    expect(next.frame?.drivers[0]?.location).toEqual({ lat: 57.0, lng: 24.2 });
    expect(next.frame?.drivers[0]?.lastSeenAt).toBe(
      '2026-08-15T12:00:01.000Z',
    );
  });

  it('ignores a location for a driver the frame does not carry (edge)', () => {
    const state = applyFrame(emptyBoard(), frame({ drivers: [] }), NOW, 'socket');
    const next = applyDriverLocation(state, {
      driverId: DRIVER,
      location: { lat: 57.0, lng: 24.2 },
      at: AT,
    });
    expect(next).toBe(state); // untouched — next frame self-heals
  });
});

describe('alerts', () => {
  it('pushes newest-first and acknowledges by id (expected)', () => {
    let state = pushUnclaimedAlert(emptyBoard(), unclaimed());
    state = pushSmsFailedAlert(state, {
      rideId: RIDE,
      kind: 'booking_confirmed',
      at: '2026-08-15T12:01:00.000Z',
    });
    expect(state.alerts.map((a) => a.kind)).toEqual([
      'sms_failed',
      'unclaimed',
    ]);

    state = acknowledgeAlert(state, state.alerts[1]!.id);
    expect(state.alerts.map((a) => a.kind)).toEqual(['sms_failed']);
  });

  it('drops a duplicate delivery but accepts a post-window re-alert (edge)', () => {
    let state = pushUnclaimedAlert(emptyBoard(), unclaimed());
    state = pushUnclaimedAlert(state, unclaimed()); // same event twice
    expect(state.alerts).toHaveLength(1);

    // 300 s later the server legitimately re-alerts the same ride — new
    // unclaimedSeconds, new entry (the client must tolerate this).
    state = pushUnclaimedAlert(state, unclaimed({ unclaimedSeconds: 390 }));
    expect(state.alerts).toHaveLength(2);
  });

  it('caps the list at ALERTS_CAP, shedding the oldest (failure)', () => {
    let state = emptyBoard();
    for (let i = 0; i < ALERTS_CAP + 5; i += 1) {
      state = pushOfflineAlert(
        state,
        new Date(NOW + i * 1000).toISOString(),
      );
    }
    expect(state.alerts).toHaveLength(ALERTS_CAP);
    // Newest survived, oldest fell off.
    expect(state.alerts[0]?.at).toBe(
      new Date(NOW + (ALERTS_CAP + 4) * 1000).toISOString(),
    );
  });
});

describe('pillFrom — the one truth derivation', () => {
  const base = {
    connected: true,
    failedAttempts: 0,
    browserOnline: true,
    nowMs: NOW,
    lastFrameAtMs: NOW - 1_000,
  };

  it('claims live only for connected + fresh frame (expected)', () => {
    expect(pillFrom(base)).toBe('live');
  });

  it('withdraws live when the frames go silent, socket flags be damned (edge)', () => {
    // The TaxiCaller failure mode: a console that looks alive while stale.
    expect(
      pillFrom({ ...base, lastFrameAtMs: NOW - STALE_MS }),
    ).toBe('reconnecting');
    expect(pillFrom({ ...base, lastFrameAtMs: null })).toBe('reconnecting');
  });

  it('reads reconnecting while disconnected but not yet given up (edge)', () => {
    expect(
      pillFrom({
        ...base,
        connected: false,
        failedAttempts: OFFLINE_AFTER_FAILURES - 1,
      }),
    ).toBe('reconnecting');
  });

  it('goes offline after the failure budget, or the browser says so (failure)', () => {
    expect(
      pillFrom({
        ...base,
        connected: false,
        failedAttempts: OFFLINE_AFTER_FAILURES,
      }),
    ).toBe('offline');
    expect(pillFrom({ ...base, browserOnline: false })).toBe('offline');
  });

  it('isStale treats "no frame ever" as stale (edge)', () => {
    expect(isStale(NOW, null)).toBe(true);
    expect(isStale(NOW, NOW - STALE_MS + 1)).toBe(false);
  });
});

/**
 * The panel's window is WIDER than the banner's, and the gap between them is
 * load-bearing (PR #236 review round 2, M2): while the pill is «Bezsaistē»
 * the read-only poll keeps refreshing `lastFrameAtMs`, so a panel reading the
 * banner's condition blanked itself with a current board. These cases pin the
 * gap rather than restating `PANEL_STALE_MS`'s digits.
 */
describe('isPanelStale — the panel trusts a frame the banner already caveats', () => {
  it('trusts a frame one poll old (expected)', () => {
    expect(isPanelStale(NOW, NOW - POLL_MS)).toBe(false);
  });

  it('still trusts one the BANNER has given up on (edge)', () => {
    // Past STALE_MS, inside PANEL_STALE_MS — the deliberate gap. Asserted
    // against both constants so it moves with them, never against 6 000.
    expect(isStale(NOW, NOW - STALE_MS)).toBe(true);
    expect(isPanelStale(NOW, NOW - STALE_MS)).toBe(false);
    expect(isPanelStale(NOW, NOW - PANEL_STALE_MS + 1)).toBe(false);
  });

  it('gives up at the window and on a hydrated frame of unknown age (failure)', () => {
    expect(isPanelStale(NOW, NOW - PANEL_STALE_MS)).toBe(true);
    expect(isPanelStale(NOW, null)).toBe(true);
  });
});

/**
 * The boundary is asserted against the IMPORTED constant, never against `60`.
 * A literal here would restate the number the promotion to `@taxi/shared`
 * exists to prevent (#234 AC #3) and would keep passing if the shared value
 * ever moved.
 */
const TTL_MS = DRIVER_LOCATION_TTL_SECONDS * 1000;

/**
 * The offset the board carries so its ages are read off the API's clock and
 * not the browser's (#238). Every case here sets `atMs` — the RECEIPT instant
 * — apart from `frame.at`, which is exactly what a clock difference looks
 * like from inside the browser.
 */
describe('applyFrame — server clock offset', () => {
  it('takes the offset from a socket frame that leads receipt (expected)', () => {
    // A browser 30 s slow: the api stamps `AT`, this machine thinks it is
    // 30 s earlier. The offset is what closes that.
    const state = applyFrame(emptyBoard(), frame(), NOW - 30_000, 'socket');

    expect(state.serverOffsetMs).toBe(30_000);
    // And it is worth having: the board now reads the driver as silent at the
    // real age instead of 30 s young.
    expect(
      driverFreshness(
        NOW - 30_000 + state.serverOffsetMs,
        new Date(NOW - TTL_MS).toISOString(),
      ),
    ).toBe('stale');
  });

  it('leaves the offset alone for a move under the step (edge)', () => {
    // The no-op property on a correctly-set machine: jitter inside
    // SERVER_OFFSET_STEP_MS never moves the stored value, so ages stay
    // monotonic between real corrections.
    const start = applyFrame(emptyBoard(), frame(), NOW, 'socket');
    expect(start.serverOffsetMs).toBe(0);

    const jittered = applyFrame(
      start,
      frame(),
      NOW - (SERVER_OFFSET_STEP_MS - 1),
      'socket',
    );

    expect(jittered.serverOffsetMs).toBe(0);
  });

  it('still catches up to a browser clock drifting below the step (edge)', () => {
    // The step is measured against the STORED offset, never the previous
    // candidate, so a drift whose per-frame move is sub-step still
    // accumulates into the comparison and trips it. Without that, a browser
    // losing 200 ms a frame would walk away from the api unboundedly while
    // every single candidate looked like jitter.
    //
    // 200 ms per 2 s frame: the 5th frame is the first with
    // |candidate - 0| >= 1 000, so the offset snaps there and the error never
    // exceeds the step.
    let state = applyFrame(emptyBoard(), frame(), NOW, 'socket');
    expect(state.serverOffsetMs).toBe(0);

    for (let n = 1; n <= 4; n += 1) {
      state = applyFrame(state, frame(), NOW - n * 200, 'socket');
    }
    expect(state.serverOffsetMs).toBe(0); // 800 ms of drift, still inside

    state = applyFrame(state, frame(), NOW - 5 * 200, 'socket');
    expect(state.serverOffsetMs).toBe(1_000);
  });

  it('never samples the clock from a REST snapshot (failure)', () => {
    // The cold-api case `applyFrame`'s docblock derives: a 3 s round trip
    // would write −3 000 ms onto a browser that is perfectly synchronised,
    // and clear any sane step while doing it.
    const state = applyFrame(emptyBoard(), frame(), NOW + 3_000, 'snapshot');

    expect(state.serverOffsetMs).toBe(0);
    expect(state.frame?.at).toBe(AT); // the frame itself still applied
  });

  it('keeps the offset it has when a frame carries a malformed at (failure)', () => {
    // Since #237 nothing malformed reaches here from either transport; this
    // is the pure function refusing to answer with NaN regardless.
    const good = applyFrame(emptyBoard(), frame(), NOW - 30_000, 'socket');
    const bad = applyFrame(
      good,
      frame({ at: 'whenever' }),
      NOW - 30_000,
      'socket',
    );

    expect(bad.serverOffsetMs).toBe(30_000);
  });
});

describe('driverFreshness', () => {
  it('calls a driver reporting one fix-interval ago live (expected)', () => {
    expect(driverFreshness(NOW, new Date(NOW - 4_000).toISOString())).toBe(
      'live',
    );
  });

  it('flips to stale exactly AT the TTL, not one tick after (edge)', () => {
    expect(driverFreshness(NOW, new Date(NOW - TTL_MS).toISOString())).toBe(
      'stale',
    );
    expect(driverFreshness(NOW, new Date(NOW - TTL_MS + 1).toISOString())).toBe(
      'live',
    );
  });

  it('stays stale however long the silence runs — the on_ride case (edge)', () => {
    // No sweep removes an `on_ride` driver (drivers.service.ts), so the row
    // can outlive the TTL by hours. It must never read as live again.
    expect(
      driverFreshness(NOW, new Date(NOW - 3 * 60 * 60 * 1000).toISOString()),
    ).toBe('stale');
  });

  it('never reports a driver with no recorded position as live (failure)', () => {
    expect(driverFreshness(NOW, null)).toBe('unknown');
  });

  it('fails an unparseable timestamp to unknown, never to live (failure)', () => {
    // `Date.parse` → NaN, and `NaN >= x` is `false`, so the unguarded
    // derivation returned 'live' — green «Raida» off a malformed field. What
    // rules this out in production is the api's own emit-side validation
    // (`realtime.service.ts:81`), not this client: `use-board.ts` parses only
    // the two cold-start paths, never the two live socket handlers (#237).
    expect(driverFreshness(NOW, 'not-a-date')).toBe('unknown');
    expect(driverFreshness(NOW, '')).toBe('unknown');
  });
});
