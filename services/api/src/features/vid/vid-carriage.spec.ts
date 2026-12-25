import { serializeCarriage, type CarriageFacts } from './vid-carriage';

/** Every field valid; each case below breaks or bends one. */
const FACTS: CarriageFacts = {
  carrierRegisterNumber: '40000000001',
  personCode: '32010112345',
  plate: 'AB-1234',
  startedAt: new Date('2026-12-25T10:00:00Z'),
  endedAt: new Date('2026-12-25T10:20:30Z'),
  distanceMeters: 12345,
  fareCents: 1999,
  commissionCents: 300,
  bookingChannel: 'app',
};

const bodyOf = (facts: CarriageFacts): Record<string, unknown> => {
  const result = serializeCarriage(facts);
  if (!result.ok) throw new Error(`refused: ${result.fields.join(',')}`);
  return JSON.parse(result.body) as Record<string, unknown>;
};

describe('serializeCarriage (#327)', () => {
  it('builds the exact VID body, keys in order, Riga wall time (expected)', () => {
    const result = serializeCarriage(FACTS);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body).toBe(
      '{"CarriersTaxpayerCode":"40000000001","DriversPersonCode":"32010112345","NumberPlate":"AB-1234","StartDateTime":"2026-12-25T12:00:00","EndDateTime":"2026-12-25T12:20:30","Distance":12.345,"ServiceFee":19.99,"Commission":3,"PaymentType":"mobileApplication"}',
    );
  });

  it('uses summer time across midnight, maps phone to providersWebsite, accepts the length limits (edge)', () => {
    expect(
      bodyOf({
        ...FACTS,
        startedAt: new Date('2026-07-01T21:30:05Z'),
      }).StartDateTime,
    ).toBe('2026-07-02T00:30:05');

    expect(bodyOf({ ...FACTS, bookingChannel: 'phone' }).PaymentType).toBe(
      'providersWebsite',
    );

    for (const facts of [
      { ...FACTS, personCode: '320101123456' },
      { ...FACTS, plate: 'AB' },
      { ...FACTS, plate: 'ABCDEFGHIJKL' },
    ]) {
      expect(serializeCarriage(facts).ok).toBe(true);
    }
  });

  it.each<[string, Partial<CarriageFacts>, string]>([
    [
      'carrier of 10',
      { carrierRegisterNumber: '4000000000' },
      'CarriersTaxpayerCode',
    ],
    [
      'carrier of 12',
      { carrierRegisterNumber: '400000000011' },
      'CarriersTaxpayerCode',
    ],
    ['person code of 10', { personCode: '3201011234' }, 'DriversPersonCode'],
    ['person code of 13', { personCode: '3201011234567' }, 'DriversPersonCode'],
    ['no person code', { personCode: null }, 'DriversPersonCode'],
    ['plate of 1', { plate: 'A' }, 'NumberPlate'],
    ['plate of 13', { plate: 'ABCDEFGHIJKLM' }, 'NumberPlate'],
    ['no plate', { plate: null }, 'NumberPlate'],
    ['no distance', { distanceMeters: null }, 'Distance'],
    ['no start time', { startedAt: null }, 'StartDateTime'],
  ])('refuses %s, naming that one field (failure)', (_label, patch, field) => {
    expect(serializeCarriage({ ...FACTS, ...patch })).toEqual({
      ok: false,
      fields: [field],
    });
  });

  it('never quotes a refused person code in its result (failure)', () => {
    const code = '3201011234567';
    const result = serializeCarriage({ ...FACTS, personCode: code });

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(code);
  });
});
