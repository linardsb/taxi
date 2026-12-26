import type {
  VidReport,
  VidReportingProvider,
  VidReportResult,
} from '@taxi/shared';
import { createHash } from 'node:crypto';

/** How the next `report` call answers. */
export type FakeVidMode = 'ok' | 'drop' | 'reject' | 'forbid';

/** The key VID's 409 uses: the body's content, here its sha256. */
export function bodyHash(body: string): string {
  return createHash('sha256').update(body).digest('hex');
}

/**
 * VID's e-reporting API, in memory (#327). Like VID it keys a duplicate on the
 * body's content, so a resend of the same bytes after a lost answer is a
 * `duplicate`, and a different body for the same ride is a new record.
 *
 * - `ok`: a body already held → `duplicate`; else store it → `delivered`.
 * - `drop`: store it as `ok` would, then lose the answer → `retryable`.
 * - `reject` (400) and `forbid` (403): store nothing.
 *
 * `queue(...)` answers the next calls in order, then `mode` again.
 */
export class FakeVid implements VidReportingProvider {
  /** What VID holds: body hash → the record. */
  readonly records = new Map<string, { rideId: string; receipt: string }>();
  /** Every call, in order, whatever the answer. */
  readonly received: { rideId: string; body: string }[] = [];
  mode: FakeVidMode = 'ok';
  private readonly queued: FakeVidMode[] = [];
  private receipts = 0;

  queue(...modes: FakeVidMode[]): void {
    this.queued.push(...modes);
  }

  /** One app per spec file: clear every record, call, queued mode and the receipt count. */
  reset(): void {
    this.records.clear();
    this.received.splice(0);
    this.queued.splice(0);
    this.mode = 'ok';
    this.receipts = 0;
  }

  recordsFor(rideId: string): number {
    return [...this.records.values()].filter((r) => r.rideId === rideId).length;
  }

  report(report: VidReport): Promise<VidReportResult> {
    this.received.push({ rideId: report.rideId, body: report.body });
    const mode = this.queued.shift() ?? this.mode;
    switch (mode) {
      case 'reject':
        return Promise.resolve({ kind: 'rejected', reason: 'http_400' });
      case 'forbid':
        return Promise.resolve({ kind: 'blocked', reason: 'http_403' });
      case 'ok':
      case 'drop': {
        const hash = bodyHash(report.body);
        if (mode === 'ok' && this.records.has(hash))
          return Promise.resolve({ kind: 'duplicate' });
        const receipt = `fake-${++this.receipts}`;
        if (!this.records.has(hash))
          this.records.set(hash, { rideId: report.rideId, receipt });
        return Promise.resolve(
          mode === 'ok'
            ? { kind: 'delivered', receipt }
            : { kind: 'retryable', reason: 'response_lost' },
        );
      }
    }
  }
}
