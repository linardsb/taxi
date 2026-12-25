import type { DrizzleQueryError } from 'drizzle-orm';

/**
 * Whether a database error is a violation of the named constraint (unique
 * index, foreign key, CHECK). Matched on the CONSTRAINT NAME rather than the
 * bare SQLSTATE, so a second constraint of the same kind is never reported as
 * this one.
 *
 * Walks `cause`, because Drizzle wraps driver errors in a DrizzleQueryError
 * and the pg fields live one level down. Reading only the top-level object
 * silently matches nothing, which surfaces as a 500 — and the tests would
 * still pass on the happy path.
 */
export function violatesConstraint(err: unknown, constraint: string): boolean {
  for (let e: unknown = err, depth = 0; e !== null && depth < 5; depth++) {
    if (typeof e !== 'object') return false;
    const pg = e as { constraint?: unknown; cause?: unknown };
    if (pg.constraint === constraint) return true;
    e = pg.cause;
  }
  return false;
}

/**
 * The SQLSTATE of a failed query: the only part of a `DrizzleQueryError` that
 * may be logged, because its message carries every bound parameter.
 */
export function sqlStateOf(error: DrizzleQueryError): string | undefined {
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}
