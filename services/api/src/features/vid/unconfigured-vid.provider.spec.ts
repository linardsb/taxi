import type { VidReportingProvider } from '@taxi/shared';
import { UnconfiguredVidProvider } from './unconfigured-vid.provider';

describe('UnconfiguredVidProvider (#327)', () => {
  it('sends nothing and answers blocked, so the outbox pauses (expected)', async () => {
    // Through the seam: the sweeper only ever calls it with a report.
    const provider: VidReportingProvider = new UnconfiguredVidProvider();

    await expect(
      provider.report({
        rideId: 'ride-1',
        credentialRef: '40000000001',
        body: '{"PaymentType":"paymentCard"}',
      }),
    ).resolves.toEqual({ kind: 'blocked', reason: 'vid_not_configured' });
  });
});
