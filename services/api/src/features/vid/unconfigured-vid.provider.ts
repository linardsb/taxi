import { Injectable } from '@nestjs/common';
import type { VidReportingProvider, VidReportResult } from '@taxi/shared';

export const VID_REPORTING_PROVIDER = 'VID_REPORTING_PROVIDER';

/**
 * The binding while the `VID_*` credential group is unset (#327).
 * It sends nothing and answers `blocked`, so the outbox pauses and
 * `ride.vid.queue_stalled` keeps saying records are not reaching VID. A stub
 * answering `delivered` would mark real rides reported that were never sent,
 * the same reasoning as `CardPaymentsDisabledProvider`. Once the group is set,
 * `HttpVidProvider` binds and the sweeper's probe drains the queue with no data
 * edit.
 */
@Injectable()
export class UnconfiguredVidProvider implements VidReportingProvider {
  report(): Promise<VidReportResult> {
    return Promise.resolve({ kind: 'blocked', reason: 'vid_not_configured' });
  }
}
