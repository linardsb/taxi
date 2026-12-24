import { describe, expect, it } from 'vitest';
import {
  adminDriverDetailSchema,
  adminDriverUpdateSchema,
  adminVehicleUpdateSchema,
} from '../src/schemas/admin-drivers';

describe('adminDriverDetailSchema decisions (#319)', () => {
  it('H1: parses a detail with its decisions and refuses one without the field (expected → failure)', () => {
    const userId = '1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
    const body = {
      userId,
      displayName: 'Anna',
      phone: '+37120000001',
      approvalStatus: 'approved',
      status: 'offline',
      createdAt: '2026-12-01T10:00:00.000Z',
      vehicles: [],
      profile: { userId, approvalStatus: 'approved' },
    };
    const decision = {
      id: '2b3c4d5e-6f7a-4b9c-8d1e-2f3a4b5c6d7e',
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
      reasonText: null,
      actorName: null,
      decidedAt: '2026-12-20T10:05:00.000Z',
    };

    expect(
      adminDriverDetailSchema.parse({ ...body, decisions: [decision] })
        .decisions,
    ).toEqual([{ ...decision, decidedAt: new Date(decision.decidedAt) }]);

    // The missing field is the only issue: no default reads it as "none".
    const refused = adminDriverDetailSchema.safeParse(body);
    expect(refused.error?.issues.map((i) => i.path)).toEqual([['decisions']]);
  });
});

describe('adminDriverUpdateSchema (#20)', () => {
  it('accepts a commission override and a display name (expected)', () => {
    expect(
      adminDriverUpdateSchema.parse({
        commissionPctOverride: 0,
        displayName: '  Anna ',
      }),
    ).toEqual({ commissionPctOverride: 0, displayName: 'Anna' });
  });

  it('keeps an explicit null override, distinct from absent (edge — null clears it)', () => {
    const parsed = adminDriverUpdateSchema.parse({
      commissionPctOverride: null,
    });
    expect(parsed).toHaveProperty('commissionPctOverride', null);
    expect(
      adminDriverUpdateSchema.parse({ isFemale: true }),
    ).not.toHaveProperty('commissionPctOverride');
  });

  it('rejects an empty patch and an out-of-range override (failure)', () => {
    expect(adminDriverUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      adminDriverUpdateSchema.safeParse({ commissionPctOverride: 101 }).success,
    ).toBe(false);
  });
});

describe('adminDriverUpdateSchema licence (#319)', () => {
  const entry = { registerNumber: 'T-1', documentRef: 'scan-1.pdf' };

  it.each([
    ['11 characters', '01019012345'],
    ['12 characters', '010190-12345'],
  ])('accepts a person code of %s as entered (expected)', (_label, code) => {
    expect(
      adminDriverUpdateSchema.parse({
        licence: { ...entry, personCode: code },
      }),
    ).toEqual({ licence: { ...entry, personCode: code } });
  });

  it.each([
    ['10 characters', '010190-123'],
    ['13 characters', '010190-123456'],
    ['11 characters with a space inside', '010190 1234'],
  ])('refuses a person code of %s (failure)', (_label, code) => {
    expect(
      adminDriverUpdateSchema.safeParse({
        licence: { ...entry, personCode: code },
      }).success,
    ).toBe(false);
  });
});

describe('adminVehicleUpdateSchema (#20)', () => {
  it('accepts a category-only patch (expected — the pricing tier is admin-set)', () => {
    expect(adminVehicleUpdateSchema.parse({ category: 'limo' })).toEqual({
      category: 'limo',
    });
  });

  it('strips id and driverId, then refuses the empty remainder (failure)', () => {
    expect(
      adminVehicleUpdateSchema.safeParse({
        id: '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
        driverId: '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
      }).success,
    ).toBe(false);
  });
});
