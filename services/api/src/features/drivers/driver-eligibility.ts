import { carriers, drivers, vehicles, type Db } from '@taxi/db';
import { APPROVAL_GATED_VERIFICATION } from '@taxi/shared';
import {
  and,
  eq,
  isNull,
  ne,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { licenceInForce } from '../../common/business-day';
import type { DbTx } from '../../common/db/db.module';
import { latestVehicleDecision } from '../approval-decisions';

/**
 * THE rule for whether a driver may work (#319, architecture K3), and the one
 * place that knows it. A driver is eligible when every item holds:
 *
 * - `approved`: `drivers.approval_status = 'approved'`;
 * - `carrier`: their carrier exists and is `active`;
 * - `carrier_licence`: that carrier's ATD licence has not expired;
 * - `driver_licence`: their register number and person code are both stored;
 * - `vehicle_licence`: they have a car in service whose licence card has not
 *   expired and that is not rejected; when their carrier entered that card,
 *   the car must be approved (#323).
 *
 * SQL fragments rather than a JS predicate, because the go-online UPDATE, the
 * roster WHERE and `assignDriver`'s car pick need the rule inside one
 * statement (L8); the per-item columns are what the 409 reasons read. A NULL
 * expiry or column compares NULL, so missing data is ineligible with no extra
 * branch. An expiry is compared only through `licenceInForce`
 * (`common/business-day.ts`): the last valid day in `BUSINESS_DAY_TIMEZONE`.
 *
 * Nothing here writes: an expiry changes no status and no decision, and
 * correcting the date makes the driver eligible again.
 */
export const ELIGIBILITY_ITEMS = [
  'approved',
  'carrier',
  'carrier_licence',
  'driver_licence',
  'vehicle_licence',
] as const;
export type EligibilityItem = (typeof ELIGIBILITY_ITEMS)[number];

/**
 * A WHERE predicate over `vehicles` (unaliased): the car belongs to the
 * driver, is in service and its licence card has not expired. The car's latest
 * decision counts too (#323): a rejected car never does, whoever entered its
 * card, and a card the carrier entered (`APPROVAL_GATED_VERIFICATION`) needs
 * an `approve`; any other card needs no decision. The only definition of a car
 * that counts, for matching and for the ride's car.
 */
export function licensedVehicle(driverId: SQLWrapper | string): SQL {
  const latest = latestVehicleDecision(vehicles.id);
  return and(
    eq(vehicles.driverId, driverId),
    isNull(vehicles.retiredAt),
    licenceInForce(vehicles.licenceCardExpiresOn),
    or(
      eq(latest, 'approve'),
      and(
        ne(vehicles.licenceCardVerifiedBy, APPROVAL_GATED_VERIFICATION),
        sql`${latest} is distinct from 'reject'`,
      ),
    ),
  )!;
}

/**
 * One boolean column per item, correlated to `drivers` in the caller's FROM.
 * The person code is tested for presence only, never selected.
 */
export function eligibilityColumns(): Record<EligibilityItem, SQL<boolean>> {
  return {
    approved: sql<boolean>`(${drivers.approvalStatus} = 'approved')`,
    carrier: sql<boolean>`exists (select 1 from ${carriers} where ${carriers.id} = ${drivers.carrierId} and ${carriers.status} = 'active')`,
    carrier_licence: sql<boolean>`exists (select 1 from ${carriers} where ${carriers.id} = ${drivers.carrierId} and ${licenceInForce(carriers.licenceExpiresOn)})`,
    driver_licence: sql<boolean>`(${drivers.taxiRegisterNumber} is not null and ${drivers.personCodeEncrypted} is not null)`,
    vehicle_licence: sql<boolean>`exists (select 1 from ${vehicles} where ${licensedVehicle(drivers.userId)})`,
  };
}

/** The whole rule: every item of `eligibilityColumns` holds. */
export function isEligible(): SQL<boolean> {
  return sql<boolean>`(${sql.join(Object.values(eligibilityColumns()), sql` and `)})`;
}

/** The items that fail, in `ELIGIBILITY_ITEMS` order. */
export function gapsOf(
  row: Record<EligibilityItem, boolean>,
): EligibilityItem[] {
  return ELIGIBILITY_ITEMS.filter((item) => !row[item]);
}

/** Accept, force-assign and reassign's refusal: `null` means eligible. */
export function assignmentRefusal(
  gaps: EligibilityItem[],
): 'driver_not_approved' | 'licence_invalid' | null {
  if (gaps.includes('approved')) return 'driver_not_approved';
  return gaps.length > 0 ? 'licence_invalid' : null;
}

/** Approve and reinstate's 409 code for the first failing item. */
export const APPROVAL_REFUSAL = {
  carrier: 'carrier_not_active',
  carrier_licence: 'carrier_licence_expired',
  driver_licence: 'driver_licence_incomplete',
  vehicle_licence: 'no_licensed_vehicle',
} as const satisfies Record<Exclude<EligibilityItem, 'approved'>, string>;

export interface EligibilityRead {
  gaps: EligibilityItem[];
  /** Any car in service, licensed or not: tells onboarding from licence trouble. */
  hasVehicle: boolean;
}

/** An unlocked read, for go-online's message only: the UPDATE decides. */
export async function readEligibility(
  db: Db,
  userId: string,
): Promise<EligibilityRead | undefined> {
  const [row] = await db
    .select({
      ...eligibilityColumns(),
      hasVehicle: sql<boolean>`exists (select 1 from ${vehicles} where ${vehicles.driverId} = ${drivers.userId} and ${vehicles.retiredAt} is null)`,
    })
    .from(drivers)
    .where(eq(drivers.userId, userId));
  return row && { gaps: gapsOf(row), hasVehicle: row.hasVehicle };
}

/**
 * Go-online's refusal after `driver_on_ride`: not approved first, then no car
 * at all (onboarding, where adding one helps), then licence trouble.
 */
export function goOnlineRefusal(
  read: EligibilityRead | undefined,
): 'driver_not_approved' | 'vehicle_required' | 'licence_invalid' {
  if (!read || read.gaps.includes('approved')) return 'driver_not_approved';
  return read.hasVehicle ? 'licence_invalid' : 'vehicle_required';
}

/**
 * The locked read a decision is made on: approve, reinstate, accept,
 * force-assign. Lock order is rides → drivers → carriers → vehicles; the
 * caller has already locked the ride where there is one, and no writer of a
 * carrier or a car takes the reverse. `FOR SHARE` on the carrier and the cars
 * makes a concurrent suspension or licence correction either commit first,
 * and be read, or wait for this transaction.
 *
 * Separate statements, because Postgres refuses `FOR SHARE` on the nullable
 * side of an outer join. Under READ COMMITTED the last statement takes a fresh
 * snapshot, so it reads what any writer the locks waited on committed.
 * `undefined` when the driver has no row.
 */
export async function lockEligibility(
  tx: DbTx,
  userId: string,
): Promise<EligibilityItem[] | undefined> {
  const [driver] = await tx
    .select({ carrierId: drivers.carrierId })
    .from(drivers)
    .where(eq(drivers.userId, userId))
    .for('update');
  if (!driver) return undefined;
  if (driver.carrierId)
    await tx
      .select({ id: carriers.id })
      .from(carriers)
      .where(eq(carriers.id, driver.carrierId))
      .for('share');
  await tx
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(and(eq(vehicles.driverId, userId), isNull(vehicles.retiredAt)))
    .for('share');
  const [row] = await tx
    .select(eligibilityColumns())
    .from(drivers)
    .where(eq(drivers.userId, userId));
  return gapsOf(row!);
}
