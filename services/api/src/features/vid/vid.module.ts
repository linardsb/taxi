import { Logger, Module } from '@nestjs/common';
import type { VidReportingProvider } from '@taxi/shared';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { vidCredentialOf } from '../../common/config/vid-env.schema';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import { DriversModule } from '../drivers';
import { HttpVidProvider } from './http-vid.provider';
import {
  UnconfiguredVidProvider,
  VID_REPORTING_PROVIDER,
} from './unconfigured-vid.provider';
import { VidDeliveryRepository } from './vid-delivery.repository';
import { VidDeliverySweeper } from './vid-delivery.sweeper';
import { VidSnapshotRepository } from './vid-snapshot.repository';
import { VidSnapshotService } from './vid-snapshot.service';

const logger = new Logger('vidReportingProviderFactory');

/**
 * `HttpVidProvider` when the `VID_*` group is complete, `UnconfiguredVidProvider`
 * otherwise, in every environment (`vid-env.schema.ts`). Logs which one bound,
 * never the base URL, client id or secret.
 */
export function vidReportingProviderFactory(env: Env): VidReportingProvider {
  const credential = vidCredentialOf(env);
  logger.log({
    event: 'ride.vid.provider_bound',
    provider: credential ? 'http' : 'unconfigured',
    at: new Date().toISOString(),
  });
  return credential
    ? new HttpVidProvider(credential)
    : new UnconfiguredVidProvider();
}

/**
 * VID reporting (#327, K9). Part 1 writes the record at completion;
 * `VidDeliverySweeper` sends it through `VID_REPORTING_PROVIDER`, bound by
 * `vidReportingProviderFactory`. The token is exported so the test harness can
 * override it, as `PaymentsModule` does. `DriversModule` supplies the person
 * code's one decrypter.
 */
@Module({
  imports: [DriversModule],
  providers: [
    VidSnapshotService,
    VidSnapshotRepository,
    VidDeliveryRepository,
    VidDeliverySweeper,
    PersonalDataCipher,
    {
      provide: VID_REPORTING_PROVIDER,
      inject: [APP_ENV],
      useFactory: vidReportingProviderFactory,
    },
  ],
  exports: [VidSnapshotService, VidDeliverySweeper, VID_REPORTING_PROVIDER],
})
export class VidModule {}
