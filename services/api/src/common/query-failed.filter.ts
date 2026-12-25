import {
  ArgumentsHost,
  Catch,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { DrizzleQueryError } from 'drizzle-orm';
import { sqlStateOf } from './db/pg-error';

/**
 * Keeps a failed query's bound parameters out of the error log (#354). Nest's
 * default handler logs an unknown error whole, and a `DrizzleQueryError`'s
 * message carries the query and every parameter: a note, a reason text.
 *
 * Catches that one type only, so it never takes `MalformedRequestFilter`'s
 * 400s whatever the registration order, and any other error still reaches
 * Nest's handler and is logged whole. It logs the SQLSTATE and the route
 * template, never the error, its `cause` (Postgres's message and `detail` can
 * quote a value) or the URL, then answers a bare 500, which Nest does not log.
 *
 * HTTP requests only: sweepers, Socket.IO handlers and fire-and-forget work
 * never reach a global HTTP filter.
 */
@Catch(DrizzleQueryError)
export class QueryFailedFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(QueryFailedFilter.name);

  override catch(exception: DrizzleQueryError, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<{
      method: string;
      route?: { path?: string };
      user?: { sub?: string };
    }>();
    this.logger.error({
      event: 'http.exception.query_failed',
      sqlState: sqlStateOf(exception) ?? null,
      method: request.method,
      route: request.route?.path ?? null,
      userId: request.user?.sub,
      at: new Date().toISOString(),
    });
    super.catch(new InternalServerErrorException(), host);
  }
}
