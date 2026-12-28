import { describe, expect, it } from 'vitest';
import {
  TRACKING_PAGE_STATES,
  trackingTokenSchema,
  trackingViewSchema,
} from '../src/schemas/tracking';

const VALID_TOKEN = 'Ab3_-6qhTGplK0vw'; // 16 base64url chars

const validView = {
  state: 'arriving',
  card: {
    trip: {
      pickup: 'Hanzas iela, Rīga',
      destination: 'Teika, Rīga',
      totalCents: 1240,
    },
    rates: {
      baseCents: 200,
      perKmCents: 80,
      perMinuteCents: 15,
      minimumFareCents: 350,
    },
    complaintsEmail: 'sudzibas@example.invalid',
    assigned: {
      carrierName: 'Saktas SIA',
      carrierRegisterNumber: '40001234567',
      driverName: 'Jānis Bērziņš',
      driverPhotoUrl: null,
      driverRegisterNumber: 'TR-123456',
      plate: 'AB1234',
    },
  },
  position: { lat: 56.95, lng: 24.1, at: '2026-08-10T12:00:00.000Z' },
  etaMinutes: 4,
  dispatchPhone: '+37160000000',
  updatedAt: '2026-08-10T12:00:00.000Z',
};

describe('trackingTokenSchema', () => {
  it('accepts a 16-char base64url token (expected)', () => {
    expect(trackingTokenSchema.parse(VALID_TOKEN)).toBe(VALID_TOKEN);
  });

  it('rejects wrong lengths (edge)', () => {
    expect(trackingTokenSchema.safeParse(VALID_TOKEN.slice(1)).success).toBe(
      false,
    );
    expect(trackingTokenSchema.safeParse(`${VALID_TOKEN}A`).success).toBe(
      false,
    );
    expect(trackingTokenSchema.safeParse('').success).toBe(false);
  });

  it('rejects the pre-#136 22-char token (failure)', () => {
    // A deliberate HARD cut-over, not a widening — no deploy had ever run
    // when #136 landed, so no 22-char link exists. If one ever does, this is
    // the assertion that has to be argued with.
    expect(
      trackingTokenSchema.safeParse('Ab3_-6qhTGplK0vwXz9y-Q').success,
    ).toBe(false);
  });

  it('rejects classic-base64 alphabet leaking in (failure)', () => {
    // + / = are base64, NOT base64url — a token built with the wrong encoder
    // must fail shape validation, not silently 404 later.
    expect(trackingTokenSchema.safeParse('Ab3+/6qhTGplK0v=').success).toBe(
      false,
    );
  });
});

describe('trackingViewSchema', () => {
  it('parses a full active-ride view (expected)', () => {
    const parsed = trackingViewSchema.parse(validView);
    expect(parsed.state).toBe('arriving');
    expect(parsed.position?.lat).toBe(56.95);
  });

  it('parses the pre-driver searching view with nulls (edge)', () => {
    const parsed = trackingViewSchema.parse({
      ...validView,
      state: 'searching',
      card: { ...validView.card, trip: null, assigned: null },
      position: null,
      etaMinutes: null,
    });
    expect(parsed.card.assigned).toBeNull();
    expect(parsed.card.trip).toBeNull();
    expect(parsed.position).toBeNull();
  });

  it('rejects Date objects — wire timestamps are ISO strings (failure)', () => {
    expect(
      trackingViewSchema.safeParse({ ...validView, updatedAt: new Date() })
        .success,
    ).toBe(false);
    expect(
      trackingViewSchema.safeParse({
        ...validView,
        position: { lat: 56.95, lng: 24.1, at: new Date() },
      }).success,
    ).toBe(false);
  });

  it('pins the page-state set so a new state visits the renderer deliberately', () => {
    expect(TRACKING_PAGE_STATES).toEqual([
      'searching',
      'assigned',
      'arriving',
      'arrived',
      'in_progress',
      'completed',
      'cancelled',
      'expired',
    ]);
  });
});
