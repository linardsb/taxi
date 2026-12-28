import { describe, expect, it } from 'vitest';
import {
  platformConfigSchema,
  platformConfigUpdateSchema,
} from '../src/schemas/platform-config';

const base = {
  id: '8d1f2c3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f',
  cityId: '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
  driverDebtLimitCents: 5000,
  dispatchPhone: '+37160000000',
  complaintsEmail: 'sudzibas@example.invalid',
  updatedAt: '2026-08-03T09:00:00.000Z',
};

describe('platformConfigSchema', () => {
  it('applies the dispatch defaults around a supplied commission (expected)', () => {
    const parsed = platformConfigSchema.parse({ ...base, commissionPct: 15 });
    expect(parsed.commissionPct).toBe(15);
    expect(parsed.hourlyGuaranteeCents).toBeNull();
    expect(parsed.weeklyGuaranteeCents).toBeNull();
    expect(parsed.defaultDispatchMode).toBe('auto_match');
    expect(parsed.offerTimeoutSeconds).toBe(20);
    expect(parsed.unclaimedAlertSeconds).toBe(60);
    expect(parsed.noDriverFoundSeconds).toBe(600);
    expect(parsed.updatedAt).toBeInstanceOf(Date);
  });

  it('accepts a 0% commission — the S6-7 pilot scenario (edge)', () => {
    expect(
      platformConfigSchema.parse({ ...base, commissionPct: 0 }).commissionPct,
    ).toBe(0);
  });

  it('rejects an empty object (failure)', () => {
    expect(platformConfigSchema.safeParse({}).success).toBe(false);
  });

  it('carries the driver debt limit as a positive magnitude (expected)', () => {
    const parsed = platformConfigSchema.parse({ ...base, commissionPct: 15 });
    // POSITIVE: a driver is blocked at `balanceCents < -driverDebtLimitCents`,
    // so the negation lives at the comparison in `toCandidates`, not here.
    expect(parsed.driverDebtLimitCents).toBe(5000);
  });

  it('requires driverDebtLimitCents — config, not constant (failure)', () => {
    // Same guard as `commissionPct` below: a zod default here would let dispatch
    // block (or fail to block) a driver on a limit nobody configured.
    const { driverDebtLimitCents: _omitted, ...withoutLimit } = base;
    const result = platformConfigSchema.safeParse({
      ...withoutLimit,
      commissionPct: 15,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) =>
          issue.path.includes('driverDebtLimitCents'),
        ),
      ).toBe(true);
    }
  });

  it('rejects a negative driver debt limit (failure)', () => {
    // A negative limit would INVERT the rule: `balanceCents < -(-5000)` blocks
    // every driver whose balance is under +5000, i.e. almost all of them.
    expect(
      platformConfigSchema.safeParse({
        ...base,
        commissionPct: 15,
        driverDebtLimitCents: -5000,
      }).success,
    ).toBe(false);
  });

  it('requires commissionPct — config, not constant (failure)', () => {
    // If this test ever needs changing, someone has turned the commission back
    // into a constant. `commissionPct` must carry NO zod default, so every
    // caller is forced to read a real config row.
    const result = platformConfigSchema.safeParse(base);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) =>
          issue.path.includes('commissionPct'),
        ),
      ).toBe(true);
    }
  });

  it.each([
    ['missing', undefined],
    ['not an email address', 'sudzibas'],
  ])(
    'refuses a complaintsEmail that is %s — config, not constant (failure)',
    (_label, complaintsEmail) => {
      const result = platformConfigSchema.safeParse({
        ...base,
        commissionPct: 15,
        complaintsEmail,
      });
      expect(result.error?.issues.map((issue) => issue.path)).toEqual([
        ['complaintsEmail'],
      ]);
    },
  );
});

describe('platformConfigUpdateSchema (#20)', () => {
  const body = {
    commissionPct: 18,
    hourlyGuaranteeCents: 1500,
    weeklyGuaranteeCents: 50000,
    driverDebtLimitCents: 7500,
    defaultDispatchMode: 'geozone_queue',
    offerTimeoutSeconds: 25,
    unclaimedAlertSeconds: 90,
    noDriverFoundSeconds: 700,
    dispatchPhone: '+37160000001',
  };

  const issuesOf = (input: unknown) => {
    const result = platformConfigUpdateSchema.safeParse(input);
    return result.success ? [] : result.error.issues;
  };

  it('T1: accepts a full body, a guarantee switched off and a 0% commission (expected)', () => {
    expect(platformConfigUpdateSchema.parse(body)).toEqual(body);
    const off = { ...body, hourlyGuaranteeCents: null, commissionPct: 0 };
    expect(platformConfigUpdateSchema.parse(off)).toEqual(off);
  });

  // Listed by hand: read from the schema, a dropped field would go unnoticed.
  it.each([
    'commissionPct',
    'hourlyGuaranteeCents',
    'weeklyGuaranteeCents',
    'driverDebtLimitCents',
    'defaultDispatchMode',
    'offerTimeoutSeconds',
    'unclaimedAlertSeconds',
    'noDriverFoundSeconds',
    'dispatchPhone',
  ])(
    'T2: refuses a body without %s instead of defaulting it (failure)',
    (field) => {
      const partial = Object.fromEntries(
        Object.entries(body).filter(([key]) => key !== field),
      );
      expect(issuesOf(partial).map((issue) => issue.path)).toEqual([[field]]);
    },
  );

  it('T2: refuses a body that names a city (failure)', () => {
    expect(issuesOf({ ...body, cityId: base.cityId })).toMatchObject([
      { code: 'unrecognized_keys', keys: ['cityId'] },
    ]);
  });

  it.each([
    ['commissionPct', 100.5],
    ['driverDebtLimitCents', 2147483648],
    ['offerTimeoutSeconds', 0],
  ])('T3: refuses %s = %d and names that field (failure)', (field, value) => {
    expect(
      issuesOf({ ...body, [field]: value }).map((issue) => issue.path),
    ).toEqual([[field]]);
  });

  it('T3: accepts the largest number a Postgres integer holds (edge)', () => {
    expect(
      platformConfigUpdateSchema.parse({
        ...body,
        driverDebtLimitCents: 2147483647,
      }).driverDebtLimitCents,
    ).toBe(2147483647);
  });
});
