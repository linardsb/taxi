import { describe, expect, it } from 'vitest';
import {
  adminDriverUpdateSchema,
  adminVehicleUpdateSchema,
  driverApprovalUpdateSchema,
} from '../src/schemas/admin-drivers';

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

  it('strips verifiedBy, which only the server sets (edge)', () => {
    expect(
      adminDriverUpdateSchema.parse({
        licence: { ...entry, verifiedBy: 'atd_lookup' },
      }),
    ).toEqual({ licence: entry });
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

describe('driverApprovalUpdateSchema (#20)', () => {
  it('refuses a status outside the three (failure)', () => {
    expect(
      driverApprovalUpdateSchema.safeParse({ status: 'vetted' }).success,
    ).toBe(false);
  });
});
