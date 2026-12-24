import { rideOfferSchema, splitFare, type OfferDecline } from '@taxi/shared';
import {
  decide,
  initialOffers,
  type OfferEffect,
  type OfferState,
  type PendingOffer,
} from './offer-state';

const types = (effects: OfferEffect[]) => effects.map((e) => e.type);

const SENT_AT = '2026-09-04T10:00:00.000Z';
const EXPIRES_AT = '2026-09-04T10:00:20.000Z'; // offerTimeoutSeconds = 20
/** Local receipt, one latency after the server sent it. */
const T0 = Date.parse(SENT_AT) + 300;

const offer = (id = '7c6b5a49-3827-4160-9504-3f2e1d0c9b8a') =>
  rideOfferSchema.parse({
    id,
    rideId: '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c',
    driverId: 'd0000000-0000-4000-8000-000000000001',
    status: 'pending',
    source: 'auto_match',
    sentAt: SENT_AT,
    expiresAt: EXPIRES_AT,
    etaSeconds: 240,
    pickup: { location: { lat: 56.95, lng: 24.11 }, address: 'Brīvības 1' },
    destination: { location: { lat: 56.97, lng: 24.18 }, address: 'Teika' },
    quote: {
      model: 'upfront_fixed',
      currency: 'EUR',
      totalCents: 1240,
      breakdown: { baseCents: 300, distanceCents: 640, timeCents: 300 },
    },
    split: splitFare(1240, { pct: 15, source: 'platform_base' }),
  });

/** What the effect runner builds from a wire event, received at `receivedAtMs`. */
const pending = (
  over: Partial<PendingOffer> = {},
  receivedAtMs = Date.parse(SENT_AT) + 300, // one latency after the server sent it
): PendingOffer => {
  const o = over.offer ?? offer();
  return {
    offer: o,
    paymentMethod: 'card',
    receivedAtMs,
    durationMs: o.expiresAt.getTime() - o.sentAt.getTime(),
    source: 'socket',
    ...over,
  };
};

const received = (p = pending()) =>
  decide(initialOffers, { type: 'offer_received', pending: p });

const REASON: OfferDecline = {
  reasonCode: 'decline_too_far',
  reasonText: null,
};
const confirm = { type: 'decline_confirmed', reason: REASON } as const;
const openSheet = (state: OfferState) =>
  decide(state, { type: 'decline_pressed' }).state;

describe('decide — receiving a card', () => {
  it('shows the card with the full server window and starts the alerts (expected)', () => {
    const p = pending();
    const { state, effects } = received(p);

    expect(state.phase).toBe('pending');
    expect(state.pending).toBe(p);
    expect(state.remainingMs).toBe(20_000);
    expect(types(effects)).toEqual(['alert_start', 'route_offer', 'announce']);
  });

  it('a duplicate delivery (socket + push, same id) is a no-op (edge)', () => {
    const first = received();
    const again = decide(first.state, {
      type: 'offer_received',
      pending: pending({}, Date.parse(SENT_AT) + 2_000),
    });
    expect(again.state).toBe(first.state);
    expect(again.effects).toEqual([]);
  });

  /**
   * F5: `deadOnArrival` compares the wire's absolute `expiresAt` against the
   * PHONE clock, so on the socket path a fast phone clock read as lateness.
   * The drop condition reduces to `skew > 2W` — 40 s at the default 20 s
   * window — and the drop is a `noop`: no card, no banner, no trace. The
   * driver reads as online on Dina's board and simply never gets work.
   */
  it('a fresh SOCKET offer on a phone clock 45 s fast still shows (edge — skew is not lateness)', () => {
    const skewed = pending({}, Date.parse(SENT_AT) + 45_000);
    const { state, effects } = received(skewed);

    expect(state.phase).toBe('pending');
    expect(types(effects)).toEqual(['alert_start', 'route_offer', 'announce']);
  });

  it('drops a late push for an offer already a full window past its deadline (edge)', () => {
    // Received 21 s after expiry: 20 s window + 1 s, so beyond the tolerance.
    // `source: 'push'` is load-bearing — the check is asked of pushes only.
    const late = pending({ source: 'push' }, Date.parse(EXPIRES_AT) + 21_000);
    const { state, effects } = received(late);
    expect(state).toBe(initialOffers);
    expect(effects).toEqual([]);
  });

  it('a different id replaces the pending card; one in flight is left alone (edge)', () => {
    const first = received();
    const other = pending({
      offer: offer('8d7c6b5a-4938-4271-8615-4a3b2c1d0e9f'),
    });
    const replaced = decide(first.state, {
      type: 'offer_received',
      pending: other,
    });
    expect(replaced.state.pending).toBe(other);

    const accepting = decide(first.state, { type: 'accept_pressed' }).state;
    const ignored = decide(accepting, {
      type: 'offer_received',
      pending: other,
    });
    expect(ignored.state).toBe(accepting);
  });

  /**
   * F2: the dedupe used to compare only against the card ON SCREEN, and every
   * clearing path nulls `pending` — so after an answer the same offer id was a
   * brand-new card. The api emits the socket event and the push together, so a
   * driver who accepts faster than Expo delivers always has one in flight; the
   * card reappeared over the active ride and `route_offer` pulled them off it.
   */
  it('a push carrying an ALREADY-ANSWERED offer id does not resurrect the card (edge)', () => {
    const first = received();
    const accepting = decide(first.state, { type: 'accept_pressed' }).state;
    const done = decide(accepting, { type: 'accepted', rideId: 'r1' }).state;
    expect(done.pending).toBeNull();

    // The push for the offer just accepted, delivered 3 s later.
    const late = decide(done, {
      type: 'offer_received',
      pending: pending({ source: 'push' }, Date.parse(SENT_AT) + 3_300),
    });

    expect(late.state.phase).toBe('idle');
    expect(late.state.pending).toBeNull();
    expect(late.effects).toEqual([]);
  });

  /**
   * The fix's own failure mode. A single `lastOfferId` remembers one card, so
   * declining A, being offered B and answering B forgets A — and A's slow push
   * then resurrects it inside the window `deadOnArrival` still tolerates
   * (one full offer window past expiry, ~40 s). Hence a bounded set, not one id.
   */
  it('a late push for an offer answered TWO cards ago is still dropped (edge — the fix’s own hole)', () => {
    const a = received();
    const declining = decide(openSheet(a.state), confirm).state;
    const afterA = decide(declining, {
      type: 'declined',
      offerId: offer().id,
    }).state;

    const bOffer = offer('22222222-3333-4444-8555-666666666666');
    const b = decide(afterA, {
      type: 'offer_received',
      pending: pending({ offer: bOffer }, Date.parse(SENT_AT) + 5_000),
    }).state;
    const bAccepting = decide(b, { type: 'accept_pressed' }).state;
    const afterB = decide(bAccepting, { type: 'accepted', rideId: 'r2' }).state;

    // A's push finally arrives, 10 s in — still inside deadOnArrival's tolerance.
    const lateA = decide(afterB, {
      type: 'offer_received',
      pending: pending({ source: 'push' }, Date.parse(SENT_AT) + 10_000),
    });

    expect(lateA.state.phase).toBe('idle');
    expect(lateA.state.pending).toBeNull();
    expect(lateA.effects).toEqual([]);
  });

  it('a genuinely new offer still shows after one was answered (expected — the guard is not a mute)', () => {
    const first = received();
    const accepting = decide(first.state, { type: 'accept_pressed' }).state;
    const done = decide(accepting, { type: 'accepted', rideId: 'r1' }).state;

    const next = pending(
      { offer: offer('11111111-2222-4333-8444-555555555555') },
      Date.parse(SENT_AT) + 3_300,
    );
    const shown = decide(done, { type: 'offer_received', pending: next });

    expect(shown.state.phase).toBe('pending');
    expect(types(shown.effects)).toEqual([
      'alert_start',
      'route_offer',
      'announce',
    ]);
  });
});

describe('decide — the countdown', () => {
  it('counts down server-relative from local receipt and clears at zero with NO decline (edge)', () => {
    const p = pending({}, T0);
    const shown = received(p).state;

    const mid = decide(shown, { type: 'tick', nowMs: T0 + 12_500 });
    expect(mid.state.remainingMs).toBe(7_500);
    expect(mid.effects).toEqual([]);

    const done = decide(mid.state, { type: 'tick', nowMs: T0 + 20_000 });
    expect(done.state.phase).toBe('idle');
    expect(done.state.pending).toBeNull();
    expect(done.state.banner).toBe('expired');
    // The sweeper owns expiry; a decline here would always meet a 409.
    expect(types(done.effects)).toEqual(['alert_stop', 'route_home']);
    expect(types(done.effects)).not.toContain('post_decline');
  });

  it('refuses an accept after zero — the dark-driver half the app owns (failure)', () => {
    const shown = received(pending({}, T0)).state;
    const expired = decide(shown, { type: 'tick', nowMs: T0 + 25_000 }).state;

    const pressed = decide(expired, { type: 'accept_pressed' });
    expect(pressed.effects).toEqual([]);
    expect(pressed.state.phase).toBe('idle');
  });

  it('keeps the clock moving but never clears while an answer is in flight (edge)', () => {
    const shown = received(pending({}, T0)).state;
    const accepting = decide(shown, { type: 'accept_pressed' }).state;
    const late = decide(accepting, { type: 'tick', nowMs: T0 + 30_000 });
    expect(late.state.phase).toBe('accepting');
    expect(late.state.remainingMs).toBe(0);
    expect(late.effects).toEqual([]);
  });
});

describe('decide — answering', () => {
  it('accept posts once, and the answer carries the card`s payment method into open_ride (expected)', () => {
    const shown = received(pending({ paymentMethod: 'card' })).state;

    const pressed = decide(shown, { type: 'accept_pressed' });
    expect(pressed.state.phase).toBe('accepting');
    expect(pressed.effects).toEqual([
      { type: 'post_accept', offerId: offer().id },
    ]);
    // A second tap while in flight posts nothing.
    expect(decide(pressed.state, { type: 'accept_pressed' }).effects).toEqual(
      [],
    );

    const rideId = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
    const done = decide(pressed.state, { type: 'accepted', rideId });
    expect(done.state.phase).toBe('idle');
    expect(done.state.pending).toBeNull();
    expect(done.effects).toEqual([
      { type: 'alert_stop' },
      { type: 'open_ride', rideId, paymentMethod: 'card' },
    ]);
  });

  it('a 409 offer_not_pending reads as `taken`; any other code as a recoverable error (failure)', () => {
    const accepting = decide(received().state, {
      type: 'accept_pressed',
    }).state;

    const taken = decide(accepting, {
      type: 'rejected',
      code: 'offer_not_pending',
    });
    expect(taken.state.phase).toBe('idle');
    expect(taken.state.banner).toBe('taken');
    expect(types(taken.effects)).toEqual(['alert_stop', 'route_home']);

    const offline = decide(accepting, { type: 'rejected', code: 'offline' });
    expect(offline.state.banner).toBe('error');
    expect(offline.state.errorCode).toBe('offline');
  });
});

describe('decide — declining with a reason (#322)', () => {
  const B_ID = '8d7c6b5a-4938-4271-8615-4a3b2c1d0e9f';
  const post = { type: 'post_decline', offerId: offer().id, reason: REASON };

  it('decline opens the sheet and sends nothing; closing it leaves the offer acceptable (expected)', () => {
    const opened = decide(received().state, { type: 'decline_pressed' });
    expect(opened.state).toMatchObject({ phase: 'pending', declineOpen: true });
    expect(opened.effects).toEqual([]);

    const closed = decide(opened.state, { type: 'decline_closed' });
    expect(closed.state).toMatchObject({
      phase: 'pending',
      declineOpen: false,
    });
    expect(closed.effects).toEqual([]);
    expect(decide(closed.state, { type: 'accept_pressed' }).effects).toEqual([
      { type: 'post_accept', offerId: offer().id },
    ]);
  });

  it('a reason stops the alerts and posts; the card goes once the server has it (expected)', () => {
    const sent = decide(openSheet(received().state), confirm);
    expect(sent.state.phase).toBe('declining');
    expect(sent.effects).toEqual([{ type: 'alert_stop' }, post]);

    const done = decide(sent.state, { type: 'declined', offerId: offer().id });
    expect(done.state).toMatchObject({
      phase: 'idle',
      pending: null,
      declineOpen: false,
      banner: null,
    });
    expect(types(done.effects)).toContain('route_home');
  });

  it('the countdown runs under the sheet: at zero both go and nothing can be sent (edge)', () => {
    const open = openSheet(received(pending({}, T0)).state);
    const mid = decide(open, { type: 'tick', nowMs: T0 + 12_500 }).state;
    expect(mid).toMatchObject({ declineOpen: true, remainingMs: 7_500 });

    const expired = decide(mid, { type: 'tick', nowMs: T0 + 20_000 });
    expect(expired.state).toMatchObject({
      phase: 'idle',
      pending: null,
      declineOpen: false,
      banner: 'expired',
    });
    expect(types(expired.effects)).toEqual(['alert_stop', 'route_home']);
    expect(decide(expired.state, confirm).effects).toEqual([]);
    expect(decide(expired.state, { type: 'accept_pressed' }).effects).toEqual(
      [],
    );
  });

  it('a withdrawal closes the sheet with the card and sends nothing (edge)', () => {
    const revoked = decide(openSheet(received().state), {
      type: 'revoked',
      offerId: offer().id,
      reason: 'cancelled',
    });
    expect(revoked.state).toMatchObject({
      phase: 'idle',
      pending: null,
      declineOpen: false,
      banner: 'cancelled',
    });
    expect(types(revoked.effects)).toEqual(['alert_stop', 'route_home']);
  });

  it('a failed decline returns to the sheet and says so; a retry posts again (failure)', () => {
    const declining = decide(openSheet(received().state), confirm).state;
    const failed = decide(declining, {
      type: 'decline_failed',
      offerId: offer().id,
      code: 'offline',
    });
    expect(failed.state).toMatchObject({
      phase: 'pending',
      declineOpen: true,
      declineFailed: true,
    });
    expect(failed.effects).toEqual([]);

    const retry = decide(failed.state, confirm);
    expect(retry.state).toMatchObject({
      phase: 'declining',
      declineFailed: false,
    });
    expect(retry.effects).toContainEqual(post);
  });

  it('a decline refused because the offer is over clears the card with an error (failure)', () => {
    const declining = decide(openSheet(received().state), confirm).state;
    const over = decide(declining, {
      type: 'decline_failed',
      offerId: offer().id,
      code: 'offer_not_pending',
    });
    expect(over.state).toMatchObject({
      phase: 'idle',
      pending: null,
      declineOpen: false,
      banner: 'error',
      errorCode: 'offer_not_pending',
    });
    expect(types(over.effects)).toEqual(['alert_stop', 'route_home']);
  });

  it('a late answer for a withdrawn offer leaves the next card alone (edge)', () => {
    const declining = decide(openSheet(received().state), confirm).state;
    const revoked = decide(declining, {
      type: 'revoked',
      offerId: offer().id,
      reason: 'cancelled',
    }).state;
    const b = decide(revoked, {
      type: 'offer_received',
      pending: pending({ offer: offer(B_ID) }),
    }).state;
    expect(b.pending?.offer.id).toBe(B_ID);

    for (const late of [
      { type: 'declined', offerId: offer().id },
      { type: 'decline_failed', offerId: offer().id, code: 'offline' },
      {
        type: 'decline_failed',
        offerId: offer().id,
        code: 'offer_not_pending',
      },
    ] as const) {
      const after = decide(b, late);
      expect(after.state).toBe(b);
      expect(after.effects).toEqual([]);
    }
  });

  it('a late push for a card replaced after its decline went unanswered is dropped (edge)', () => {
    const declining = decide(openSheet(received().state), confirm).state;
    const failed = decide(declining, {
      type: 'decline_failed',
      offerId: offer().id,
      code: 'offline',
    }).state;
    const b = decide(failed, {
      type: 'offer_received',
      pending: pending({ offer: offer(B_ID) }, Date.parse(SENT_AT) + 9_000),
    }).state;
    expect(b.pending?.offer.id).toBe(B_ID);

    // 10 s in: well inside `deadOnArrival`'s tolerance for a push.
    const late = decide(b, {
      type: 'offer_received',
      pending: pending({ source: 'push' }, Date.parse(SENT_AT) + 10_000),
    });
    expect(late.state).toBe(b);
    expect(late.effects).toEqual([]);
  });

  it('while the server is not answering the sheet neither opens nor sends (failure)', () => {
    const offline = { type: 'reachability', unreachable: true } as const;
    const shown = decide(received().state, offline).state;
    const pressed = decide(shown, { type: 'decline_pressed' });
    expect(pressed.state).toBe(shown);
    expect(pressed.effects).toEqual([]);

    const open = decide(openSheet(received().state), offline).state;
    expect(open.declineOpen).toBe(true);
    const confirmed = decide(open, confirm);
    expect(confirmed.state).toBe(open);
    expect(confirmed.effects).toEqual([]);
  });
});

describe('decide — revocation and the rest', () => {
  it('a revoke for the pending id clears with the matching banner; another id is ignored (edge)', () => {
    const shown = received().state;
    const other = decide(shown, {
      type: 'revoked',
      offerId: '8d7c6b5a-4938-4271-8615-4a3b2c1d0e9f',
      reason: 'taken',
    });
    expect(other.state).toBe(shown);

    for (const reason of ['expired', 'taken', 'cancelled'] as const) {
      const revoked = decide(shown, {
        type: 'revoked',
        offerId: offer().id,
        reason,
      });
      expect(revoked.state.phase).toBe('idle');
      expect(revoked.state.banner).toBe(reason);
      expect(types(revoked.effects)).toEqual(['alert_stop', 'route_home']);
    }
  });

  it('a revoke racing an in-flight accept is ignored — the REST answer wins (Q3, edge)', () => {
    const accepting = decide(received().state, {
      type: 'accept_pressed',
    }).state;
    const raced = decide(accepting, {
      type: 'revoked',
      offerId: offer().id,
      reason: 'taken',
    });
    expect(raced.state).toBe(accepting);
    expect(raced.effects).toEqual([]);
  });

  it('queue, speed and banner dismissal are plain state, no effects (expected)', () => {
    const queue = {
      driverId: 'd0000000-0000-4000-8000-000000000001',
      geozoneId: '00000000-0000-4000-8000-000000000102',
      geozoneSlug: 'rix',
      position: 2,
      size: 5,
      at: SENT_AT,
    };
    const withQueue = decide(initialOffers, { type: 'queue', event: queue });
    expect(withQueue.state.queue).toBe(queue);
    expect(withQueue.effects).toEqual([]);

    const moving = decide(withQueue.state, { type: 'speed', mps: 4.2 });
    expect(moving.state.speedMps).toBe(4.2);

    const errored: OfferState = {
      ...moving.state,
      banner: 'error',
      errorCode: 'offline',
    };
    const dismissed = decide(errored, { type: 'banner_dismissed' });
    expect(dismissed.state.banner).toBeNull();
    expect(dismissed.state.errorCode).toBeNull();
    expect(dismissed.effects).toEqual([]);
  });
});

describe('decide — what the countdown says (#279)', () => {
  const announces = (effects: OfferEffect[]) =>
    effects.filter((e) => e.type === 'announce');

  it('announces the whole window once, at arrival (#279, expected)', () => {
    expect(announces(received(pending({}, T0)).effects)).toEqual([
      { type: 'announce', seconds: 20 },
    ]);
  });

  it('rounds a part-second window up, as the card draws it (#279, edge)', () => {
    expect(
      announces(received(pending({ durationMs: 7_300 }, T0)).effects),
    ).toEqual([{ type: 'announce', seconds: 8 }]);
  });

  it('no tick announces, whenever it falls (#279, edge)', () => {
    let state = received(pending({}, T0)).state;
    for (const at of [5_000, 10_000, 15_000, 19_000]) {
      const next = decide(state, { type: 'tick', nowMs: T0 + at });
      expect(next.effects).toEqual([]);
      state = next.state;
    }
  });

  it('expiry clears the card with no announcement (#279, failure)', () => {
    const shown = received(pending({}, T0)).state;
    const done = decide(shown, { type: 'tick', nowMs: T0 + 20_000 });
    expect(types(done.effects)).toEqual(['alert_stop', 'route_home']);
  });
});
