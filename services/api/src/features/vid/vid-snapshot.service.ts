import { Injectable, Logger } from '@nestjs/common';
import type { FareSplit } from '@taxi/shared';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import type { DbTx } from '../../common/db/db.module';
import { DriverLicenceRepository } from '../drivers';
import { serializeCarriage } from './vid-carriage';
import { VidSnapshotRepository } from './vid-snapshot.repository';

/**
 * Writes a completed ride's VID record (#327, K9): snapshot revision 1 and its
 * `pending` delivery, inside `complete()`'s transaction, so the record and the
 * completion commit together. Fare and commission are the settled split
 * `complete()` already holds, never re-read.
 *
 * A ride whose facts break VID's field rules still completes (Linards, 25 Dec):
 * no rows, one `ride.vid.snapshot_refused` with the failing field names. Once
 * the data is repaired, calling `record` again writes revision 1; the unique
 * `(ride_id, revision)` refuses a second one. Nothing from the facts or the
 * body is ever logged.
 */
@Injectable()
export class VidSnapshotService {
  private readonly logger = new Logger(VidSnapshotService.name);

  constructor(
    private readonly snapshots: VidSnapshotRepository,
    private readonly licences: DriverLicenceRepository,
    private readonly cipher: PersonalDataCipher,
  ) {}

  async record(tx: DbTx, rideId: string, split: FareSplit): Promise<void> {
    const { orderId, driverId, ...facts } = await this.snapshots.readFacts(
      tx,
      rideId,
    );
    const personCode =
      driverId === null
        ? null
        : await this.licences.personCodeForReport(tx, driverId);
    const fareCents = split.totalCents;
    const commissionCents = split.commissionCents;
    const carriage = serializeCarriage({
      ...facts,
      personCode,
      fareCents,
      commissionCents,
    });
    if (!carriage.ok) {
      this.logger.error({
        event: 'ride.vid.snapshot_refused',
        rideId,
        orderId,
        driverId,
        fields: carriage.fields,
        at: new Date().toISOString(),
      });
      return;
    }
    // Every fact passed the rules, so none of these is null.
    await this.snapshots.insertRecord(tx, {
      rideId,
      carrierRegisterNumber: facts.carrierRegisterNumber!,
      plate: facts.plate!,
      startedAt: facts.startedAt!,
      endedAt: facts.endedAt!,
      distanceMeters: facts.distanceMeters!,
      distanceSource: carriage.distanceSource,
      fareCents,
      commissionCents,
      paymentType: carriage.paymentType,
      bodyEncrypted: this.cipher.encrypt(carriage.body),
    });
  }
}
