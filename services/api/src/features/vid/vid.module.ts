import { Module } from '@nestjs/common';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import { DriversModule } from '../drivers';
import { VidSnapshotRepository } from './vid-snapshot.repository';
import { VidSnapshotService } from './vid-snapshot.service';

/**
 * VID reporting (#327, K9). Part 1 writes the record at completion; delivery
 * to VID builds on this slice. `DriversModule` supplies the person code's one
 * decrypter.
 */
@Module({
  imports: [DriversModule],
  providers: [VidSnapshotService, VidSnapshotRepository, PersonalDataCipher],
  exports: [VidSnapshotService],
})
export class VidModule {}
