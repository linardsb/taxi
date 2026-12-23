import { describe, expect, it } from 'vitest';
import {
  carrierCreateSchema,
  carrierUpdateSchema,
} from '../src/schemas/carrier';

/** A valid `POST /admin/carriers` body (#319). */
const body = {
  legalName: 'SIA Pārvadātājs',
  registerNumber: '40003000000',
  vatStatus: 'registered' as const,
  licence: {
    number: 'ATD-0001',
    expiresOn: '2027-03-31',
    documentRef: 'scan-0001.pdf',
  },
};

const withExpiry = (expiresOn: string) => ({
  ...body,
  licence: { ...body.licence, expiresOn },
});

describe('carrierCreateSchema (#319)', () => {
  it('accepts an 11-character register number and a leap-day expiry (expected)', () => {
    const parsed = carrierCreateSchema.parse(withExpiry('2028-02-29'));
    expect(parsed.registerNumber).toBe('40003000000');
    // A calendar date, kept as the text that was sent: no timezone applies.
    expect(parsed.licence.expiresOn).toBe('2028-02-29');
  });

  it.each([
    ['10 characters', '4000300000'],
    ['12 characters', '400030000000'],
    ['11 characters with a space inside', '40003 00000'],
  ])('refuses a register number of %s (failure)', (_label, registerNumber) => {
    expect(
      carrierCreateSchema.safeParse({ ...body, registerNumber }).success,
    ).toBe(false);
  });

  it.each([
    ['30 February, which is no date', '2027-02-30'],
    ['year 0000, which Postgres refuses', '0000-01-01'],
  ])('refuses an expiry of %s (edge)', (_label, expiresOn) => {
    expect(carrierCreateSchema.safeParse(withExpiry(expiresOn)).success).toBe(
      false,
    );
  });

  it('strips status and licence.verifiedBy sent beside valid fields (edge — server-set)', () => {
    const parsed = carrierCreateSchema.parse({
      ...body,
      status: 'active',
      licence: { ...body.licence, verifiedBy: 'atd_lookup' },
    });
    expect(parsed).not.toHaveProperty('status');
    expect(parsed.licence).not.toHaveProperty('verifiedBy');
    expect(parsed.licence).toEqual(body.licence);
  });
});

describe('carrierUpdateSchema (#319)', () => {
  it('accepts a single field (expected)', () => {
    expect(carrierUpdateSchema.parse({ legalName: 'SIA Jauns' })).toEqual({
      legalName: 'SIA Jauns',
    });
  });

  it('strips status and licence.verifiedBy beside a valid field (edge)', () => {
    const parsed = carrierUpdateSchema.parse({
      status: 'active',
      licence: { ...body.licence, verifiedBy: 'atd_lookup' },
    });
    expect(parsed).not.toHaveProperty('status');
    expect(parsed.licence).not.toHaveProperty('verifiedBy');
  });

  it('refuses a body of only status, which strips to empty (failure)', () => {
    expect(carrierUpdateSchema.safeParse({ status: 'active' }).success).toBe(
      false,
    );
    expect(carrierUpdateSchema.safeParse({}).success).toBe(false);
  });
});
