import { Inject, Injectable, Logger } from '@nestjs/common';
import { drivers, type Db } from '@taxi/db';
import type { DriverLicenceEntry, OwnDriverLicence } from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { PersonalDataCipher } from '../../../common/crypto/personal-data-cipher';
import { DRIZZLE, type DbTx } from '../../../common/db/db.module';
import { adminLicence } from '../../carriers';

/** The licence columns of `drivers`; `personCodeEncrypted` absent = leave it. */
type LicenceColumns = Pick<
  typeof drivers.$inferInsert,
  | 'taxiRegisterNumber'
  | 'personCodeEncrypted'
  | 'licenceVerifiedBy'
  | 'licenceDocumentRef'
>;

/**
 * The only place that decrypts or writes `drivers.person_code_encrypted`
 * (#319, K3). The code is encrypted here, before any SQL, so the clear value
 * is never a query parameter either. Whole-row reads of `drivers` do load the
 * ciphertext; `toProfile`, an explicit column list, is what drops it there.
 */
@Injectable()
export class DriverLicenceRepository {
  private readonly logger = new Logger(DriverLicenceRepository.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly cipher: PersonalDataCipher,
  ) {}

  /**
   * The driver's own licence data, for `GET /drivers/me` and nothing else.
   * An unreadable code (lost or changed key) is `null` and an error log, never
   * a throw: this answer is the driver app's whole bootstrap.
   */
  async findOwn(userId: string): Promise<OwnDriverLicence | null> {
    const [row] = await this.db
      .select({
        registerNumber: drivers.taxiRegisterNumber,
        stored: drivers.personCodeEncrypted,
      })
      .from(drivers)
      .where(eq(drivers.userId, userId))
      .limit(1);
    if (!row || row.registerNumber === null) return null;
    return {
      registerNumber: row.registerNumber,
      personCode: this.decryptOrLog(row.stored, userId),
    };
  }

  /**
   * The clear code for the driver's VID snapshot (#327), read in the caller's
   * transaction; `features/vid` is its one caller. Absent or unreadable is
   * `null`, and the snapshot is then refused, never thrown.
   */
  async personCodeForReport(tx: DbTx, userId: string): Promise<string | null> {
    const [row] = await tx
      .select({ stored: drivers.personCodeEncrypted })
      .from(drivers)
      .where(eq(drivers.userId, userId))
      .limit(1);
    return this.decryptOrLog(row?.stored ?? null, userId);
  }

  /** An unreadable code (lost or changed key) is `null` and an error log. */
  private decryptOrLog(stored: string | null, userId: string): string | null {
    if (stored === null) return null;
    const personCode = this.cipher.decrypt(stored);
    if (personCode === null)
      this.logger.error({
        event: 'driver.licence.person_code_unreadable',
        driverId: userId,
        at: new Date().toISOString(),
      });
    return personCode;
  }

  /**
   * The columns for the caller's `UPDATE drivers`, so the licence and the
   * carrier link change in one statement and leave one history row. `null`
   * clears all four; an entry without a person code keeps the stored one.
   *
   * A re-sent identical code is left out: a fresh IV would make it look
   * changed and write a history row nobody can delete. The read locks the row
   * so that comparison still holds when the caller writes.
   */
  async writeColumns(
    tx: DbTx,
    userId: string,
    entry: DriverLicenceEntry | null,
  ): Promise<LicenceColumns> {
    if (entry === null)
      return {
        taxiRegisterNumber: null,
        personCodeEncrypted: null,
        licenceVerifiedBy: null,
        licenceDocumentRef: null,
      };
    const { registerNumber, documentRef, personCode, verifiedBy } =
      adminLicence(entry);
    const columns: LicenceColumns = {
      taxiRegisterNumber: registerNumber,
      licenceVerifiedBy: verifiedBy,
      licenceDocumentRef: documentRef,
    };
    if (personCode === undefined) return columns;

    const [row] = await tx
      .select({ stored: drivers.personCodeEncrypted })
      .from(drivers)
      .where(eq(drivers.userId, userId))
      .for('update');
    if (row?.stored && this.cipher.decrypt(row.stored) === personCode)
      return columns;
    return { ...columns, personCodeEncrypted: this.cipher.encrypt(personCode) };
  }
}
