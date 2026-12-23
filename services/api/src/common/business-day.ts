/**
 * The timezone a business day is cut in: the ledger's "today" (#14) and the
 * last valid day of a licence (#319). Single-city pilot: Rīga. Postgres does
 * the arithmetic; the api never computes a midnight.
 */
export const BUSINESS_DAY_TIMEZONE = 'Europe/Riga';
