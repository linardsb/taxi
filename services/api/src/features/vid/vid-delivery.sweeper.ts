import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { VidReportingProvider, VidReportResult } from '@taxi/shared';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import { VID_REPORTING_PROVIDER } from './unconfigured-vid.provider';
import {
  VidDeliveryRepository,
  type VidDeliveryOutcome,
  type VidDeliveryRow,
} from './vid-delivery.repository';
import {
  VID_BATCH_LIMIT,
  VID_STALL_ALERT_MS,
  VID_SWEEP_INTERVAL_MS,
} from './vid.policy';

/**
 * Sends the VID outbox (#327, part 2, K9): every `pending` `vid_deliveries`
 * row, as its snapshot's stored body, decrypted here and nowhere else. A
 * background process like `DispatchSweeper`: no timer under `NODE_ENV=test`,
 * `tick(nowMs)` awaitable from a spec, each pass isolated, one tick at a time.
 * No transaction is held across a provider call.
 *
 * All state is in the rows. Any `blocked` row pauses the queue: each sweep then
 * resends only the oldest `blocked` row (the probe), and the queue resumes in
 * the same sweep once VID answers it. A `retryable` answer leaves the row as
 * it was and ends the sweep; `findDue` backs it off from `updated_at`.
 *
 * A body that cannot be decrypted is never sent: the row turns `rejected`
 * (`body_unreadable`) with no provider call, and the rows behind it still go.
 *
 * `attempts` counts calls to the provider. A 409 (`duplicate`) after an
 * earlier call means VID kept a send whose answer was lost: `delivered`. On
 * the first call it stays `duplicate`, the case the research doc says to flag.
 *
 * Logs never carry the body or anything in it; `last_response` holds only the
 * provider's fixed `reason` code.
 */
@Injectable()
export class VidDeliverySweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VidDeliverySweeper.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  /** When `queue_stalled` last fired; cleared once the queue is no longer stalled. */
  private lastStallAlertMs: number | undefined;

  constructor(
    private readonly deliveries: VidDeliveryRepository,
    private readonly cipher: PersonalDataCipher,
    @Inject(VID_REPORTING_PROVIDER)
    private readonly provider: VidReportingProvider,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;

    this.timer = setInterval(() => void this.tick(), VID_SWEEP_INTERVAL_MS);
    // Never hold the process open on its own account.
    this.timer.unref();
  }

  /** Without this jest hangs after the suite and CI times out rather than fails. */
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(nowMs = Date.now()): Promise<void> {
    // Two overlapping sweeps would send the same row twice.
    if (this.running) return;
    this.running = true;
    try {
      await this.runPass('send', () => this.sendDue(new Date(nowMs)));
      await this.runPass('stall_alert', () => this.alertStall(nowMs));
    } finally {
      this.running = false;
    }
  }

  private async runPass(pass: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      // The error's name only: a query error's message carries its bound params.
      this.logger.error({
        event: 'ride.vid.sweep_failed',
        pass,
        reason: error instanceof Error ? error.name : 'unknown',
        at: new Date().toISOString(),
      });
    }
  }

  private async sendDue(now: Date): Promise<void> {
    const probe = await this.deliveries.oldestBlocked();
    if (probe && !(await this.send(probe))) return;
    for (const row of await this.deliveries.findDue(now, VID_BATCH_LIMIT)) {
      if (!(await this.send(row))) return;
    }
  }

  /** Sends one row and stores the answer; `false` ends this sweep. */
  private async send(row: VidDeliveryRow): Promise<boolean> {
    const body = this.cipher.decrypt(row.bodyEncrypted);
    // An unreadable body (written under a lost or changed key) can never be
    // sent: a dead letter, and the rows behind it still go. `attempts` stays
    // as it was: 0 means it was never sent; above 0, VID may hold the record
    // from a send whose answer was lost, which only VID's EDS report settles
    // before `revise`.
    const result: VidReportResult =
      body === null
        ? { kind: 'rejected', reason: 'body_unreadable' }
        : await this.provider.report({
            rideId: row.rideId,
            credentialRef: row.credentialRef,
            body,
          });
    const attempts = body === null ? row.attempts : row.attempts + 1;
    const outcome = this.outcomeOf(row, result, attempts);
    await this.deliveries.saveOutcome(row.id, outcome);

    const fields = {
      rideId: row.rideId,
      deliveryId: row.id,
      revision: row.revision,
      attempts,
      at: new Date().toISOString(),
    };
    switch (result.kind) {
      case 'delivered':
      case 'duplicate':
        this.logger.log({
          event: 'ride.vid.delivery_succeeded',
          ...fields,
          status: outcome.status,
        });
        return true;
      case 'rejected':
        this.logger.error({
          event: 'ride.vid.delivery_rejected',
          ...fields,
          reason: result.reason,
        });
        return true;
      case 'retryable':
        this.logger.warn({
          event: 'ride.vid.delivery_retried',
          ...fields,
          reason: result.reason,
        });
        return false;
      case 'blocked':
        // The pause alert, once per row: a probe that stays blocked is quiet.
        if (row.status !== 'blocked')
          this.logger.error({
            event: 'ride.vid.delivery_blocked',
            ...fields,
            reason: result.reason,
          });
        return false;
    }
  }

  private outcomeOf(
    row: VidDeliveryRow,
    result: VidReportResult,
    attempts: number,
  ): VidDeliveryOutcome {
    const lastResponse = 'reason' in result ? result.reason : result.kind;
    switch (result.kind) {
      case 'delivered':
        return {
          status: 'delivered',
          attempts,
          lastResponse,
          receipt: result.receipt,
        };
      case 'duplicate':
        return {
          status: row.attempts > 0 ? 'delivered' : 'duplicate',
          attempts,
          lastResponse,
        };
      case 'retryable':
        return { status: row.status, attempts, lastResponse };
      default:
        return { status: result.kind, attempts, lastResponse };
    }
  }

  /**
   * `ride.vid.queue_stalled` once the oldest undelivered row is
   * `VID_STALL_ALERT_MS` old, then at most once per that window while it stays
   * so: a 403 pause otherwise backs up with no other sign.
   */
  private async alertStall(nowMs: number): Promise<void> {
    const oldest = await this.deliveries.oldestUndelivered();
    const ageMs = oldest ? nowMs - oldest.createdAt.getTime() : 0;
    if (!oldest || ageMs < VID_STALL_ALERT_MS) {
      this.lastStallAlertMs = undefined;
      return;
    }
    if (
      this.lastStallAlertMs !== undefined &&
      nowMs - this.lastStallAlertMs < VID_STALL_ALERT_MS
    )
      return;
    this.lastStallAlertMs = nowMs;
    this.logger.error({
      event: 'ride.vid.queue_stalled',
      oldestDeliveryId: oldest.id,
      ageSeconds: Math.floor(ageMs / 1000),
      undelivered: oldest.count,
      at: new Date().toISOString(),
    });
  }
}
