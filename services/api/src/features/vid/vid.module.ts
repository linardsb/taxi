import { Module } from '@nestjs/common';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import { DriversModule } from '../drivers';
import {
  UnconfiguredVidProvider,
  VID_REPORTING_PROVIDER,
} from './unconfigured-vid.provider';
import { VidDeliveryRepository } from './vid-delivery.repository';
import { VidDeliverySweeper } from './vid-delivery.sweeper';
import { VidSnapshotRepository } from './vid-snapshot.repository';
import { VidSnapshotService } from './vid-snapshot.service';

/**
 * VID reporting (#327, K9). Part 1 writes the record at completion; part 2's
 * `VidDeliverySweeper` sends it through `VID_REPORTING_PROVIDER`, which binds
 * `UnconfiguredVidProvider` until the HTTP adapter (part 3). The token is
 * exported so the test harness can override it, as `PaymentsModule` does.
 * `DriversModule` supplies the person code's one decrypter.
 */
@Module({
  imports: [DriversModule],
  providers: [
    VidSnapshotService,
    VidSnapshotRepository,
    VidDeliveryRepository,
    VidDeliverySweeper,
    PersonalDataCipher,
    { provide: VID_REPORTING_PROVIDER, useClass: UnconfiguredVidProvider },
  ],
  exports: [VidSnapshotService, VidDeliverySweeper, VID_REPORTING_PROVIDER],
})
export class VidModule {}
