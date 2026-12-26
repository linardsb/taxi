import { Logger } from '@nestjs/common';
import type { VidReportingProvider } from '@taxi/shared';
import type { Env } from '../../common/config/env.schema';
import type { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import type {
  VidDeliveryOutcome,
  VidDeliveryRepository,
} from './vid-delivery.repository';
import { VidDeliverySweeper } from './vid-delivery.sweeper';

/** Payloads the sweeper's `Logger` emits, at log, error AND warn. */
const captureLog = async (
  run: () => Promise<void>,
): Promise<Record<string, unknown>[]> => {
  const levels = ['log', 'error', 'warn'] as const;
  const spies = levels.map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => {}),
  );
  try {
    await run();
    return spies.flatMap((spy) =>
      spy.mock.calls.map(([payload]) => payload as Record<string, unknown>),
    );
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
};

describe('VidDeliverySweeper', () => {
  it("records a probe's new blocked reason in last_response without a second delivery_blocked line (edge)", async () => {
    // The row the stand-in provider blocked earlier, now the paused queue's probe.
    const blockedRow = {
      id: 'delivery-1',
      status: 'blocked' as const,
      lastResponse: 'vid_not_configured',
      attempts: 3,
      rideId: 'ride-1',
      revision: 1,
      bodyEncrypted: 'ciphertext-1',
      credentialRef: '40003000000',
    };
    const saved: [string, VidDeliveryOutcome][] = [];
    const repo = {
      oldestBlocked: () => Promise.resolve(blockedRow),
      findDue: () => Promise.resolve([]),
      oldestUndelivered: () => Promise.resolve(undefined),
      saveOutcome: (id: string, outcome: VidDeliveryOutcome) => {
        saved.push([id, outcome]);
        return Promise.resolve();
      },
    } as unknown as VidDeliveryRepository;
    const cipher = { decrypt: () => '{}' } as unknown as PersonalDataCipher;
    const provider = {
      report: () =>
        Promise.resolve({ kind: 'blocked', reason: 'auth_http_401' }),
    } as unknown as VidReportingProvider;
    const env = { NODE_ENV: 'test' } as Env;
    const sweeper = new VidDeliverySweeper(repo, cipher, provider, env);

    const lines = await captureLog(() => sweeper.tick(Date.now()));

    expect(saved).toEqual([
      [
        'delivery-1',
        expect.objectContaining({
          status: 'blocked',
          lastResponse: 'auth_http_401',
          attempts: 4,
        }),
      ],
    ]);
    // The runbook's VID section tells operators to read last_response because this line stays quiet.
    expect(lines).not.toContainEqual(
      expect.objectContaining({ event: 'ride.vid.delivery_blocked' }),
    );
  });
});
