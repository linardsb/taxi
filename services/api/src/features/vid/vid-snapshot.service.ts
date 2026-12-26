import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Db } from '@taxi/db';
import type { FareSplit } from '@taxi/shared';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import { DRIZZLE, type DbTx } from '../../common/db/db.module';
import { DriverLicenceRepository } from '../drivers';
import { serializeCarriage } from './vid-carriage';
import { VidSnapshotRepository } from './vid-snapshot.repository';

/** The money a snapshot carries: the settled split, or the superseded snapshot's. */
type SnapshotMoney = { fareCents: number; commissionCents: number };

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
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly snapshots: VidSnapshotRepository,
    private readonly licences: DriverLicenceRepository,
    private readonly cipher: PersonalDataCipher,
  ) {}

  async record(tx: DbTx, rideId: string, split: FareSplit): Promise<void> {
    const snapshot = await this.build(tx, rideId, {
      fareCents: split.totalCents,
      commissionCents: split.commissionCents,
    });
    if (snapshot) await this.snapshots.insertRecord(tx, snapshot);
  }

  /**
   * The next revision, allowed only once the latest one is `rejected`: VID
   * answered it 400, or its body could not be decrypted to send
   * (`body_unreadable`). After a 400 VID stored nothing. After
   * `body_unreadable` it may hold the record: a send whose answer was lost can
   * land before the key changed, and a second record cannot be withdrawn (K9,
   * D4: VID has no correction call). `attempts` 0 means no call was ever made;
   * above 0 proves nothing, since the stand-in probe, timeouts and 5xx answers
   * all raise it. Only VID's EDS report «Pārskats par taksometru datu
   * saņemšanu tiešsaistē» settles it, so a caller (none yet) must check that
   * report before revising such a row. The new revision supersedes the latest and keeps
   * its fare and commission, the frozen record of the completion; the other
   * facts are read again, which is the repair.
   */
  async revise(
    rideId: string,
  ): Promise<'revised' | 'refused' | 'not_rejected'> {
    return this.db.transaction(async (tx) => {
      const latest = await this.snapshots.latestForRevise(tx, rideId);
      if (latest?.status !== 'rejected') return 'not_rejected';
      const snapshot = await this.build(tx, rideId, latest);
      if (!snapshot) return 'refused';
      await this.snapshots.insertRecord(tx, snapshot, {
        revision: latest.revision + 1,
        supersedes: latest.id,
      });
      return 'revised';
    });
  }

  /** The snapshot row's values, or `null` after logging the refusal. */
  private async build(tx: DbTx, rideId: string, money: SnapshotMoney) {
    const { orderId, driverId, ...facts } = await this.snapshots.readFacts(
      tx,
      rideId,
    );
    const personCode =
      driverId === null
        ? null
        : await this.licences.personCodeForReport(tx, driverId);
    const { fareCents, commissionCents } = money;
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
      return null;
    }
    // Every fact passed the rules, so none of these is null.
    return {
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
    };
  }
}
