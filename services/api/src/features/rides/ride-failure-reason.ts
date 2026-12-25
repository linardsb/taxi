import { InternalServerErrorException } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { sqlStateOf } from '../../common/db/pg-error';

/**
 * The `reason` a failed ride request, or a failed status event (#322), may
 * log. Drizzle's `DrizzleQueryError` puts every bound parameter in its message
 * (`params: …`): the ride insert binds Dina's note (#303), the pickup PIN and
 * the tracking token, the event insert a decline's or cancel's text. So a query
 * failure is reduced to its SQLSTATE; any other error keeps its message.
 */
export function rideFailureReason(error: unknown): string {
  if (error instanceof DrizzleQueryError) {
    const code = sqlStateOf(error);
    return code === undefined ? 'query_failed' : `query_failed:${code}`;
  }
  return error instanceof Error ? error.message : 'unknown';
}

/**
 * What either failure rethrows (PR #304 H1). A `DrizzleQueryError` is
 * swapped for a bare 500 with no `cause`, so its params reach no log; the
 * caller's own log line has already recorded the SQLSTATE. In a request,
 * `QueryFailedFilter` would do the same, but `transitionInTx` also runs from
 * the dispatch sweeper, which logs a failure's `error.message`. Any other error
 * is rethrown unchanged, so a 4xx or 503 from the quote keeps its status.
 */
export function rideFailureToThrow(error: unknown): unknown {
  return error instanceof DrizzleQueryError
    ? new InternalServerErrorException()
    : error;
}
