import type { DriverCandidate, RideRequest } from '@taxi/shared';
import type { DriverMatchAttributes, NearbyDriver } from '../../drivers';
import { etaSecondsFor } from '../dispatch.policy';

/**
 * Whether the driver's licensed cars can serve the ride: category and child
 * seat. `categories` and `hasChildSeat` count licensed cars only (#319), so
 * an expired car never matches. Accept re-checks it under its locks.
 */
export function vehicleMatches(
  a: DriverMatchAttributes,
  request: RideRequest,
): boolean {
  return (
    a.categories.includes(request.category) &&
    (!request.options.childSeat || a.hasChildSeat)
  );
}

/**
 * The eligibility filter both strategies share: a proximity list in, the
 * drivers who may actually be offered THIS ride out, nearest-first order
 * preserved.
 *
 * A pure function — no DI, no I/O — so it unit-tests directly and neither
 * strategy can drift from the other on who is eligible.
 */
export function toCandidates(
  nearby: NearbyDriver[],
  attrs: DriverMatchAttributes[],
  request: RideRequest,
  driverDebtLimitCents: number,
): DriverCandidate[] {
  const byDriver = new Map(attrs.map((a) => [a.driverId, a]));
  const candidates: DriverCandidate[] = [];

  for (const driver of nearby) {
    const a = byDriver.get(driver.driverId);
    // A position in Redis with no Postgres row: presence and the durable record
    // disagree, and the durable one decides.
    if (!a) continue;

    // Checked against Postgres even though Redis already excludes offline
    // drivers: these are two stores, and `drivers.status` is the durable truth.
    if (a.status !== 'online') continue;

    // `driver-eligibility.ts` (#319), read from Postgres each round: a licence
    // that expired at midnight changes neither `status` nor Redis until the
    // presence sweep (#364), so an online driver can be ineligible for a while.
    if (a.eligibility.length > 0) continue;

    if (!vehicleMatches(a, request)) continue;

    // `=== true`, never truthiness: `isFemale` is `boolean | null` and `null`
    // means "not stated". A rider who asked for a female driver must not be
    // matched to an unknown.
    if (request.options.femaleDriver && a.isFemale !== true) continue;

    // The block is the LIMIT, not zero. It only applies to debt carried from
    // pre-#317 rides; on card-only a balance only rises (#325). The limit is `platform_config.driver_debt_limit_cents`
    // (€50 for the pilot), carried on the DispatchContext; never a literal.
    if (a.balanceCents < -driverDebtLimitCents) continue;

    candidates.push({
      driverId: driver.driverId,
      location: driver.location,
      status: a.status,
      etaSeconds: etaSecondsFor(driver.distanceMeters),
    });
  }

  return candidates;
}
