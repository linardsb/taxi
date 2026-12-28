import { Logger } from '@nestjs/common';
import type { Env } from '../../../common/config/env.schema';
import type { DriversService } from '../drivers.service';
import { PRESENCE_SWEEP_INTERVAL_MS } from '../location/driver-location.policy';
import type { DriverLocationStore } from '../location/driver-location.store';
import { DriverPresenceSweeper } from './driver-presence.sweeper';

const env = (NODE_ENV: Env['NODE_ENV']) => ({ NODE_ENV }) as Env;

function build(
  over: Partial<{
    markDarkDrivers: jest.Mock;
    sendDueNudges: jest.Mock;
    findMatchAttributes: jest.Mock;
    markOfflineByServer: jest.Mock;
    sendPush: jest.Mock;
  }> = {},
  nodeEnv: Env['NODE_ENV'] = 'test',
) {
  const markDarkDrivers =
    over.markDarkDrivers ?? jest.fn(() => Promise.resolve(0));
  const sendDueNudges = over.sendDueNudges ?? jest.fn(() => Promise.resolve());
  const markOfflineByServer =
    over.markOfflineByServer ?? jest.fn(() => Promise.resolve(true));
  const sendPush = over.sendPush ?? jest.fn(() => Promise.resolve());
  const drivers = {
    markDarkDrivers,
    sendDueNudges,
    findMatchAttributes:
      over.findMatchAttributes ?? jest.fn(() => Promise.resolve([])),
    markOfflineByServer,
    sendPush,
  } as unknown as DriversService;
  const locations = {
    listOnline: jest.fn(() =>
      Promise.resolve([{ driverId: 'd1', lastSeenMs: null }]),
    ),
  } as unknown as DriverLocationStore;
  return {
    sweeper: new DriverPresenceSweeper(drivers, locations, env(nodeEnv)),
    markDarkDrivers,
    sendDueNudges,
    markOfflineByServer,
    sendPush,
  };
}

describe('DriverPresenceSweeper (#14)', () => {
  const T = 1_800_000_000_000;

  it('runs the dark pass then the nudge pass once per tick, on the tick clock (expected)', async () => {
    const { sweeper, markDarkDrivers, sendDueNudges } = build();

    await sweeper.tick(T);

    expect(markDarkDrivers).toHaveBeenCalledTimes(1);
    expect(markDarkDrivers).toHaveBeenCalledWith(T);
    expect(sendDueNudges).toHaveBeenCalledTimes(1);
    expect(sendDueNudges).toHaveBeenCalledWith(new Date(T));
    // Dark first, so a driver dark for 30 s is nudged on the same tick.
    expect(markDarkDrivers.mock.invocationCallOrder[0]).toBeLessThan(
      sendDueNudges.mock.invocationCallOrder[0]!,
    );
  });

  it('a throwing dark pass still runs the nudge pass and logs sweep_pass_failed (failure)', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { sweeper, sendDueNudges } = build({
      markDarkDrivers: jest.fn(() => Promise.reject(new Error('pg blinked'))),
    });

    await expect(sweeper.tick(T)).resolves.toBeUndefined();

    expect(sendDueNudges).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'driver.presence.sweep_pass_failed',
        pass: 'mark_dark',
        reason: 'pg blinked',
      }),
    );
    error.mockRestore();
  });

  it('licence gate T7 (#364): a failing eligibility read takes nobody offline, still runs the nudge pass and logs sweep_pass_failed (failure)', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { sweeper, sendDueNudges, markOfflineByServer } = build({
      findMatchAttributes: jest.fn(() =>
        Promise.reject(new Error('pg blinked')),
      ),
    });

    try {
      await expect(sweeper.tick(T)).resolves.toBeUndefined();

      expect(markOfflineByServer).not.toHaveBeenCalled();
      expect(sendDueNudges).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'driver.presence.sweep_pass_failed',
          pass: 'mark_ineligible',
          reason: 'pg blinked',
        }),
      );
    } finally {
      error.mockRestore();
    }
  });

  it('licence gate T9 (#364): a driver the offline write left alone gets no push (edge)', async () => {
    const { sweeper, markOfflineByServer, sendPush } = build({
      findMatchAttributes: jest.fn(() =>
        Promise.resolve([{ driverId: 'd1', eligibility: ['vehicle_licence'] }]),
      ),
      // `false`: on a ride, or already offline.
      markOfflineByServer: jest.fn(() => Promise.resolve(false)),
    });

    await sweeper.tick(T);

    expect(markOfflineByServer).toHaveBeenCalledWith('d1', 'ineligible', T);
    expect(sendPush).not.toHaveBeenCalled();
  });

  it('licence gate T10 (#364): a push that hangs holds up neither the next driver nor the nudge pass (failure)', async () => {
    const { sweeper, markOfflineByServer, sendPush, sendDueNudges } = build({
      findMatchAttributes: jest.fn(() =>
        Promise.resolve([
          { driverId: 'd1', eligibility: ['carrier'] },
          { driverId: 'd2', eligibility: ['carrier'] },
        ]),
      ),
      sendPush: jest.fn(() => new Promise<void>(() => undefined)),
    });

    await sweeper.tick(T);

    expect(markOfflineByServer).toHaveBeenCalledTimes(2);
    expect(sendPush).toHaveBeenCalledTimes(2);
    expect(sendDueNudges).toHaveBeenCalledTimes(1);
  });

  it('an in-flight tick makes the overlapping one a no-op (edge)', async () => {
    let release!: () => void;
    const gate = new Promise<number>((resolve) => {
      release = () => resolve(0);
    });
    const { sweeper, markDarkDrivers } = build({
      markDarkDrivers: jest.fn(() => gate),
    });

    const first = sweeper.tick(T);
    await sweeper.tick(T + 1); // returns immediately — no second pass
    expect(markDarkDrivers).toHaveBeenCalledTimes(1);

    release();
    await first;
    await sweeper.tick(T + 2); // the lock is released after the first
    expect(markDarkDrivers).toHaveBeenCalledTimes(2);
  });

  it('does not start the interval under NODE_ENV=test, and does elsewhere (edge)', () => {
    jest.useFakeTimers();
    try {
      build({}, 'test').sweeper.onModuleInit();
      expect(jest.getTimerCount()).toBe(0);

      const { sweeper, markDarkDrivers } = build({}, 'development');
      sweeper.onModuleInit();
      expect(jest.getTimerCount()).toBe(1);
      jest.advanceTimersByTime(PRESENCE_SWEEP_INTERVAL_MS);
      expect(markDarkDrivers).toHaveBeenCalledTimes(1);

      sweeper.onModuleDestroy();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
