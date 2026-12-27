import { Inject, Injectable } from '@nestjs/common';
import { carriers, type Db } from '@taxi/db';
import {
  approvalMove,
  type ApprovalDecisionBody,
  type Carrier,
  type CarrierCreate,
  type CarrierStatus,
  type CarrierUpdate,
  type Licence,
  type LicenceEntry,
} from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '../../common/db/db.module';
import { violatesConstraint } from '../../common/db/pg-error';
import { insertApprovalDecision } from '../approval-decisions';

type CarrierRow = typeof carriers.$inferSelect;

/**
 * The caller's ceiling, not a page — the `AdminDriversRepository` shape.
 * `expected`: the pilot has a handful of carriers, so 500 is headroom; no
 * cursor, so a list over it loses its last rows by name.
 */
const LIST_LIMIT = 500;

export type DecideResult =
  | { outcome: 'not_found' }
  | { outcome: 'not_allowed'; from: CarrierStatus }
  | { outcome: 'ok'; from: CarrierStatus; carrier: Carrier };

/**
 * THE one owner of how an admin's licence entry is verified (#319). Until the
 * lawyer answers B1, an admin's entry is `admin_document_check`. Never read
 * from a request body; an ATD lookup becomes a second writer, not a reshape.
 * `carrierLicence` below is the other writer's.
 */
export function adminLicence<T extends object>(
  entry: T,
): T & Pick<Licence, 'verifiedBy'> {
  return { ...entry, verifiedBy: 'admin_document_check' };
}

/**
 * THE one owner of how a carrier's licence entry is verified (#323): the
 * carrier attests to the driver or the car it adds, `carrier_attestation`.
 * Never read from a request body.
 */
export function carrierLicence<T extends object>(
  entry: T,
): T & Pick<Licence, 'verifiedBy'> {
  return { ...entry, verifiedBy: 'carrier_attestation' };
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
export function toCarrier(row: CarrierRow): Carrier {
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
 * an explicit column ALLOWLIST. `status` is written only by `decide`, with its
 * approval decision; `payoutAccountRef` and `id` by none. Never spread a body here.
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

  /**
   * One transaction: lock the carrier, check the move against
   * `ALLOWED_DECISIONS`, write the status, append the decision. The lock is
   * what makes two identical requests one 200 and one 409: the second reads
   * the status the first committed. The carrier trigger writes the version
   * row holding the previous status.
   */
  async decide(
    id: string,
    actorId: string,
    body: ApprovalDecisionBody,
  ): Promise<DecideResult> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ status: carriers.status })
        .from(carriers)
        .where(eq(carriers.id, id))
        .for('update');
      if (!row) return { outcome: 'not_found' };
      const to = approvalMove(row.status, body.decision);
      if (!to) return { outcome: 'not_allowed', from: row.status };
      const [updated] = await tx
        .update(carriers)
        .set({ status: to })
        .where(eq(carriers.id, id))
        .returning();
      await insertApprovalDecision(tx, {
        subject: { kind: 'carrier', id },
        decision: body.decision,
        reasonCode: body.reasonCode,
        reasonText: body.reasonText,
        actorId,
      });
      return { outcome: 'ok', from: row.status, carrier: toCarrier(updated!) };
    });
  }
}
