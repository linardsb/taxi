import { Logger } from '@nestjs/common';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { HttpVidProvider } from './http-vid.provider';
import {
  UnconfiguredVidProvider,
  VID_REPORTING_PROVIDER,
} from './unconfigured-vid.provider';
import { VidModule, vidReportingProviderFactory } from './vid.module';

// `satisfies Partial<Env>` checks the keys against the schema before the cast,
// so a typo in a `VID_*` key is a compile error rather than a green case
// testing a field the factory never reads (as in `auth.module.spec.ts`).
const env = (NODE_ENV: Env['NODE_ENV'], over: Partial<Env> = {}) =>
  ({ NODE_ENV, ...over }) satisfies Partial<Env> as Env;

const VID_GROUP: Partial<Env> = {
  VID_BASE_URL: 'https://vid.test',
  VID_CLIENT_ID: 'client-1',
  VID_CLIENT_SECRET: 'secret-1',
};

/** Payloads the factory's module-level `Logger` emits, at log, error AND warn. */
const captureBootLog = (run: () => void): Record<string, unknown>[] => {
  const levels = ['log', 'error', 'warn'] as const;
  const spies = levels.map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => {}),
  );
  try {
    run();
    return spies.flatMap((spy) =>
      spy.mock.calls.map(([payload]) => payload as Record<string, unknown>),
    );
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
};

describe('vidReportingProviderFactory', () => {
  it.each(['development', 'production'] as const)(
    'binds UnconfiguredVidProvider under %s when no VID_* is set (edge)',
    (NODE_ENV) => {
      captureBootLog(() => {
        expect(vidReportingProviderFactory(env(NODE_ENV))).toBeInstanceOf(
          UnconfiguredVidProvider,
        );
      });
    },
  );

  it.each(['development', 'production'] as const)(
    'binds HttpVidProvider under %s when the VID_* group is complete (expected)',
    (NODE_ENV) => {
      captureBootLog(() => {
        expect(
          vidReportingProviderFactory(env(NODE_ENV, VID_GROUP)),
        ).toBeInstanceOf(HttpVidProvider);
      });
    },
  );

  it('logs one ride.vid.provider_bound naming http and never the credential (expected)', () => {
    const lines = captureBootLog(() => {
      vidReportingProviderFactory(env('production', VID_GROUP));
    });

    expect(lines).toEqual([
      expect.objectContaining({
        event: 'ride.vid.provider_bound',
        provider: 'http',
      }),
    ]);
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain('client-1');
    expect(logged).not.toContain('secret-1');
    expect(logged).not.toContain('https://vid.test');
  });

  it('is what the module actually binds VID_REPORTING_PROVIDER to (expected)', () => {
    const providers = Reflect.getMetadata('providers', VidModule) as {
      provide?: unknown;
      useFactory?: unknown;
      inject?: unknown[];
    }[];
    const vid = providers.find((p) => p.provide === VID_REPORTING_PROVIDER);

    expect(vid?.useFactory).toBe(vidReportingProviderFactory);
    expect(vid?.inject).toEqual([APP_ENV]);
  });
});
