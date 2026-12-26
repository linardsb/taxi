import type { Env } from '../../common/config/env.schema';
import type { StaffAccessLogRepository } from './staff-access-log.repository';
import { StaffAccessLogSweeper } from './staff-access-log.sweeper';

const HOUR_MS = 3_600_000;

function build(NODE_ENV: Env['NODE_ENV']) {
  const purgeOlderThan = jest.fn(() => Promise.resolve(0));
  const repo = { purgeOlderThan } as unknown as StaffAccessLogRepository;
  return {
    sweeper: new StaffAccessLogSweeper(repo, { NODE_ENV } as Env),
    purgeOlderThan,
  };
}

/** The purge's schedule. What a pass deletes is T6 in `privacy.integration.spec.ts`. */
describe('StaffAccessLogSweeper (#320)', () => {
  it('purges once an hour, and never starts under NODE_ENV=test (expected + edge)', () => {
    jest.useFakeTimers();
    try {
      build('test').sweeper.onModuleInit();
      expect(jest.getTimerCount()).toBe(0);

      const { sweeper, purgeOlderThan } = build('development');
      sweeper.onModuleInit();
      expect(jest.getTimerCount()).toBe(1);
      jest.advanceTimersByTime(HOUR_MS);
      expect(purgeOlderThan).toHaveBeenCalledTimes(1);

      sweeper.onModuleDestroy();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
