import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import {
  STAFF_ACCESS_RETENTION_MS,
  StaffAccessLogRepository,
} from './staff-access-log.repository';

const PURGE_INTERVAL_MS = 3_600_000;

/**
 * Deletes `staff_access_log` rows older than 365 days (#320), mirroring
 * `DriverPresenceSweeper`: hourly, no timer under `NODE_ENV=test`, and
 * `tick(nowMs)` awaitable from a spec with no fake clock. No overlap guard:
 * two passes deleting the same rows is harmless.
 */
@Injectable()
export class StaffAccessLogSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StaffAccessLogSweeper.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly repo: StaffAccessLogRepository,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;

    this.timer = setInterval(() => void this.tick(), PURGE_INTERVAL_MS);
    // Never hold the process open on its own account.
    this.timer.unref();
  }

  /** Without this jest hangs after the suite and CI times out rather than fails. */
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass. A failure is logged, never thrown, so the next hour still runs. */
  async tick(nowMs = Date.now()): Promise<void> {
    try {
      const deleted = await this.repo.purgeOlderThan(
        new Date(nowMs - STAFF_ACCESS_RETENTION_MS),
      );
      this.logger.log({
        event: 'privacy.staff_access.purge_completed',
        deleted,
        at: new Date().toISOString(),
      });
    } catch (error) {
      // The error's name only: a query error's message carries its bound params.
      this.logger.error({
        event: 'privacy.staff_access.purge_failed',
        reason: error instanceof Error ? error.name : 'unknown',
        at: new Date().toISOString(),
      });
    }
  }
}
