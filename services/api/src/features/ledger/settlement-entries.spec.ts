import { splitFare, type FareSplit } from '@taxi/shared';
import {
  buildSettlementEntries,
  driverBalanceDelta,
  type LedgerEntryDraft,
  type SettlementInput,
} from './settlement-entries';

const RIDER_ID = '5a5a5a5a-1111-4222-8333-444444444444';
const DRIVER_ID = 'd0000000-0000-4000-8000-000000000001';

/**
 * Built with `splitFare`, never by hand — that way every fixture is itself proof
 * the split is legal (it parses through `fareSplitSchema`'s no-cent-leak
 * refinement on the way out).
 */
const split = (totalCents: number, pct = 15): FareSplit =>
  splitFare(totalCents, { pct, source: 'platform_base' });

const input = (totalCents = 1_000, pct = 15): SettlementInput => ({
  paymentMethod: 'card',
  riderId: RIDER_ID,
  driverId: DRIVER_ID,
  split: split(totalCents, pct),
});

const sumOf = (entries: LedgerEntryDraft[]): number =>
  entries.reduce((acc, e) => acc + e.amountCents, 0);

const forOwner = (entries: LedgerEntryDraft[], ownerType: string) =>
  entries.filter((e) => e.ownerType === ownerType);

describe('buildSettlementEntries', () => {
  it('posts a card ride as six entries: rider 0, driver +net, platform −net (expected)', () => {
    const entries = buildSettlementEntries(input());

    expect(entries).toHaveLength(6);
    expect(sumOf(entries)).toBe(0);
    // The rider is a BALANCE, not a spend log — this is the property the
    // `card_settlement` pair (and its enum value) exists to buy.
    expect(sumOf(forOwner(entries, 'rider'))).toBe(0);
    expect(sumOf(forOwner(entries, 'driver'))).toBe(850);
    // Contra: the platform is the negated sum of everyone else's claims.
    expect(sumOf(forOwner(entries, 'platform'))).toBe(-850);
    // Revenue is the per-entry-type read, not the account's aggregate.
    expect(
      sumOf(
        entries.filter(
          (e) => e.ownerType === 'platform' && e.entryType === 'commission',
        ),
      ),
    ).toBe(150);
    expect(entries.every((e) => Number.isInteger(e.amountCents))).toBe(true);
    // The platform is the only owner with no id.
    expect(entries.filter((e) => e.ownerId === null)).toHaveLength(2);
  });

  it('writes the commission rows as ZERO rather than skipping them at 0% (edge)', () => {
    // The evidenced S6-7 pilot. A written zero proves the commission was
    // computed, and keeps the entry shape identical for every ride.
    const entries = buildSettlementEntries(input(1_000, 0));

    const commission = entries.filter((e) => e.entryType === 'commission');
    expect(commission).toHaveLength(2);
    expect(commission.every((e) => e.amountCents === 0)).toBe(true);
    expect(entries).toHaveLength(6);
    expect(sumOf(entries)).toBe(0);
    expect(sumOf(forOwner(entries, 'driver'))).toBe(1_000);
  });

  it('stays exact on a fare whose commission rounds (edge)', () => {
    // 15% of 999 is 149.85 → 150, so the net is 849 BY SUBTRACTION. Nothing
    // leaks, because `splitFare` derives the net rather than rounding it too.
    const entries = buildSettlementEntries(input(999));

    expect(sumOf(entries)).toBe(0);
    expect(sumOf(forOwner(entries, 'rider'))).toBe(0);
    expect(sumOf(forOwner(entries, 'driver'))).toBe(849);
  });

  it.each([1, 7, 350, 999, 1_000, 12_345, 1_000_000])(
    'balances to zero and nets the rider to zero for %i cents (failure/invariant)',
    (totalCents) => {
      const entries = buildSettlementEntries(input(totalCents));

      expect(sumOf(entries)).toBe(0);
      expect(sumOf(forOwner(entries, 'rider'))).toBe(0);
    },
  );
});

describe('driverBalanceDelta', () => {
  it('equals driverNetCents (failure/invariant)', () => {
    // This is what makes `drivers.balance_cents == SUM(driver entries)` true by
    // construction rather than by two agreeing implementations.
    const card = input();

    expect(driverBalanceDelta(buildSettlementEntries(card), DRIVER_ID)).toBe(
      card.split.driverNetCents,
    );
  });

  it('ignores rows belonging to another driver (edge)', () => {
    const entries = buildSettlementEntries(input());

    expect(
      driverBalanceDelta(entries, 'd0000000-0000-4000-8000-000000000009'),
    ).toBe(0);
  });
});
