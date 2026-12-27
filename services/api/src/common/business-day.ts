import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/**
 * The timezone a business day is cut in: the ledger's "today" (#14) and the
 * last valid day of a licence (#319). Single-city pilot: Rīga. Postgres does
 * the arithmetic; the api never computes a midnight.
 */
export const BUSINESS_DAY_TIMEZONE = 'Europe/Riga';

/** Today's date in `BUSINESS_DAY_TIMEZONE`, computed by Postgres. */
export function businessDay(at: SQL = sql`now()`): SQL<string> {
  return sql<string>`(${at} at time zone ${BUSINESS_DAY_TIMEZONE})::date`;
}

/**
 * The one expiry comparison (#319, #323): a licence is in force through its
 * expiry, the last valid day, in `BUSINESS_DAY_TIMEZONE`. NULL in, NULL out,
 * so a missing expiry never counts as in force.
 */
export function licenceInForce(expiresOn: SQLWrapper): SQL<boolean> {
  return sql<boolean>`(${expiresOn} >= ${businessDay()})`;
}
