import { Inject, Injectable } from '@nestjs/common';
import { carriers, type Db } from '@taxi/db';
import type {
  Carrier,
  CarrierCreate,
  CarrierUpdate,
  Licence,
  LicenceEntry,
} from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '../../common/db/db.module';
import { violatesConstraint } from '../../common/db/pg-error';

type CarrierRow = typeof carriers.$inferSelect;

/**
 * The caller's ceiling, not a page — the `AdminDriversRepository` shape.
 * `expected`: the pilot has a handful of carriers, so 500 is headroom; no
 * cursor, so a list over it loses its last rows by name.
 */
const LIST_LIMIT = 500;

/**
 * THE one owner of how an admin's licence entry is verified (#319). Until the
 * lawyer answers B1, an admin's entry is `admin_document_check`. Never read
 * from a request body; an ATD lookup becomes a second writer, not a reshape.
 */
export function adminLicence<T extends object>(
  entry: T,
): T & Pick<Licence, 'verifiedBy'> {
  return { ...entry, verifiedBy: 'admin_document_check' };
}

/** Carriers' register number is unique (`carriers_register_number_uix`). */
export function isRegisterNumberConflict(err: unknown): boolean {
  return violatesConstraint(err, 'carriers_register_number_uix');
}

/** The four licence columns, written together so provenance sits beside its values. */
function licenceColumns(entry: LicenceEntry) {
  const l = adminLicence(entry);
  return {
    licenceNumber: l.number,
    licenceExpiresOn: l.expiresOn,
    licenceVerifiedBy: l.verifiedBy,
    licenceDocumentRef: l.documentRef,
  };
}

/** `payoutAccountRef` is deliberately not on the wire (#325 fills it). */
function toCarrier(row: CarrierRow): Carrier {
  return {
    id: row.id,
    legalName: row.legalName,
    registerNumber: row.registerNumber,
    vatStatus: row.vatStatus,
    status: row.status,
    licence: {
      number: row.licenceNumber,
      expiresOn: row.licenceExpiresOn,
      verifiedBy: row.licenceVerifiedBy,
      documentRef: row.licenceDocumentRef,
    },
    createdAt: row.createdAt,
  };
}

/**
 * Admin-only reads and writes of carriers (#319). Every `.values`/`.set` is
 * an explicit column ALLOWLIST: `status` (an approval decision's to write),
 * `payoutAccountRef` and `id` are in none of them. Never spread a body here.
 * Carriers are corrected, never deleted; each change writes a
 * `carrier_versions` row by trigger (migration 0021).
 */
@Injectable()
export class CarriersRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async create(input: CarrierCreate): Promise<Carrier> {
    const [row] = await this.db
      .insert(carriers)
      .values({
        legalName: input.legalName,
        registerNumber: input.registerNumber,
        vatStatus: input.vatStatus,
        ...licenceColumns(input.licence),
      })
      .returning();
    return toCarrier(row!);
  }

  async list(): Promise<Carrier[]> {
    const rows = await this.db
      .select()
      .from(carriers)
      .orderBy(carriers.legalName)
      .limit(LIST_LIMIT);
    return rows.map(toCarrier);
  }

  async find(id: string): Promise<Carrier | undefined> {
    const [row] = await this.db
      .select()
      .from(carriers)
      .where(eq(carriers.id, id))
      .limit(1);
    return row && toCarrier(row);
  }

  /** `undefined` when there is no such carrier. */
  async update(id: string, patch: CarrierUpdate): Promise<Carrier | undefined> {
    const [row] = await this.db
      .update(carriers)
      .set({
        ...(patch.legalName === undefined
          ? {}
          : { legalName: patch.legalName }),
        ...(patch.registerNumber === undefined
          ? {}
          : { registerNumber: patch.registerNumber }),
        ...(patch.vatStatus === undefined
          ? {}
          : { vatStatus: patch.vatStatus }),
        ...(patch.licence === undefined ? {} : licenceColumns(patch.licence)),
      })
      .where(eq(carriers.id, id))
      .returning();
    return row && toCarrier(row);
  }
}
