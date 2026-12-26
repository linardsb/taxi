import { Injectable } from '@nestjs/common';
import type { VidReportingProvider, VidReportResult } from '@taxi/shared';

export const VID_REPORTING_PROVIDER = 'VID_REPORTING_PROVIDER';

/**
 * The binding in every environment until the HTTP adapter lands (#327, part 3).
 * It sends nothing and answers `blocked`, so the outbox pauses and
 * `ride.vid.queue_stalled` keeps saying records are not reaching VID. A stub
 * answering `delivered` would mark real rides reported that were never sent,
 * the same reasoning as `CardPaymentsDisabledProvider`. Part 3 replaces the
 * binding and the sweeper's probe then drains the queue with no data edit.
 */
@Injectable()
export class UnconfiguredVidProvider implements VidReportingProvider {
  report(): Promise<VidReportResult> {
    return Promise.resolve({ kind: 'blocked', reason: 'vid_not_configured' });
  }
}
