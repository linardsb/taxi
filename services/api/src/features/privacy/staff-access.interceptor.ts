import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JwtClaims } from '@taxi/shared';
import { concatMap, type Observable } from 'rxjs';
import {
  STAFF_ACCESS_KEY,
  type StaffAccessMetadata,
} from './staff-access.decorator';
import { StaffAccessLogRepository } from './staff-access-log.repository';

/**
 * The one writer of `staff_access_log` (#320, K11). Global, and a no-op on any
 * handler without `@StaffAccess`.
 *
 * The row is written AFTER the handler succeeds and BEFORE the response
 * leaves, and awaited: a read whose record cannot be written fails, and a read
 * that a guard, pipe or handler refused writes nothing. Logs nothing — the row
 * is the record, and a lookup's phone must never reach a log line.
 */
@Injectable()
export class StaffAccessInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly repo: StaffAccessLogRepository,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const meta = this.reflector.get<StaffAccessMetadata | undefined>(
      STAFF_ACCESS_KEY,
      ctx.getHandler(),
    );
    if (!meta) return next.handle();

    const req = ctx.switchToHttp().getRequest<{
      method: string;
      // The route TEMPLATE, never `req.url`: `GET /customers/lookup` carries `?phone=`.
      route: { path: string };
      params: Record<string, string>;
      user: JwtClaims;
    }>();

    return next.handle().pipe(
      concatMap(async (result: unknown) => {
        await this.repo.record({
          actorId: req.user.sub,
          subjectId: meta.subject?.(req.params, result) ?? null,
          route: `${req.method} ${req.route.path}`,
        });
        return result;
      }),
    );
  }
}
