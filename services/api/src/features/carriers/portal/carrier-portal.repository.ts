import { Inject, Injectable } from '@nestjs/common';
import { carriers, carrierUsers, drivers, users, type Db } from '@taxi/db';
import {
  readDisplayName,
  type Carrier,
  type CarrierDriver,
  type CarrierDriverCreate,
  type UserRole,
} from '@taxi/shared';
import { desc, eq } from 'drizzle-orm';
import { DRIZZLE } from '../../../common/db/db.module';
import { driverApprovalNotice } from '../../approval-decisions';
import { carrierLicence, toCarrier } from '../carriers.repository';
import type { CarrierScope } from './carrier-scope';

/**
 * The caller's ceiling, not a page, as `AdminDriversRepository`'s. `expected`:
 * a pilot carrier has a handful of drivers; no cursor, so a list over 500
 * loses its oldest rows.
 */
const DRIVER_LIST_LIMIT = 500;

/**
 * The carrier portal's reads and its one write, adding a driver (#323, K4).
 * Every method but `carrierIdFor` takes a `CarrierScope` first and uses it:
 * a carrier's drivers and cars (cars are piece 4a of #323) are read here, and
 * a driver is added here, never by an id from the request. Its trips are read
 * through `TripsRepository` (`features/trips`), the one read of past trips.
 * `carrierIdFor` is the scope guard's lookup and nothing else's.
 */
@Injectable()
export class CarrierPortalRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async carrierIdFor(userId: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ carrierId: carrierUsers.carrierId })
      .from(carrierUsers)
      .where(eq(carrierUsers.userId, userId))
      .limit(1);
    return row?.carrierId;
  }

  /** Always found: `carrier_users` FKs `carriers`, and a carrier cannot be deleted. */
  async own(scope: CarrierScope): Promise<Carrier> {
    const [row] = await this.db
      .select()
      .from(carriers)
      .where(eq(carriers.id, scope.carrierId))
      .limit(1);
    return toCarrier(row!);
  }

  /**
   * Mints the driver's login and a pending `drivers` row for the scope's
   * carrier, in one transaction. A phone that already has a user, of any role,
   * is refused, never linked (Linards, 26 Dec): `ON CONFLICT DO NOTHING` on
   * `users_phone_unique` decides it in the same statement, so a concurrent
   * sign-up cannot slip between a read and the insert. The driver takes the
   * row over at first OTP sign-in, where the stored role wins
   * (`AuthRepository.findOrCreate`).
   */
  async addDriver(
    scope: CarrierScope,
    input: CarrierDriverCreate,
  ): Promise<CarrierDriver | 'phone_taken'> {
    return this.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          phone: input.phone,
          role: 'driver',
          displayName: input.displayName,
        })
        .onConflictDoNothing({ target: users.phone })
        .returning({ id: users.id });
      if (!user) return 'phone_taken' as const;

      const licence = carrierLicence(input);
      const [row] = await tx
        .insert(drivers)
        .values({
          userId: user.id,
          carrierId: scope.carrierId,
          taxiRegisterNumber: licence.registerNumber,
          licenceVerifiedBy: licence.verifiedBy,
          licenceDocumentRef: licence.documentRef,
        })
        .returning({ approvalStatus: drivers.approvalStatus });
      return {
        userId: user.id,
        displayName: input.displayName,
        phone: input.phone,
        approvalStatus: row!.approvalStatus,
        registerNumber: licence.registerNumber,
        notice: null,
      };
    });
  }

  /**
   * The scope's drivers, newest login first, with what each is told of the
   * admin's decision. A named column list: a whole `drivers` row carries the
   * person code's ciphertext.
   */
  async drivers(scope: CarrierScope): Promise<CarrierDriver[]> {
    const rows = await this.db
      .select({
        userId: drivers.userId,
        displayName: users.displayName,
        phone: users.phone,
        approvalStatus: drivers.approvalStatus,
        registerNumber: drivers.taxiRegisterNumber,
      })
      .from(drivers)
      .innerJoin(users, eq(users.id, drivers.userId))
      .where(eq(drivers.carrierId, scope.carrierId))
      .orderBy(desc(users.createdAt))
      .limit(DRIVER_LIST_LIMIT);
    return Promise.all(
      rows.map(async (r) => ({
        ...r,
        displayName: readDisplayName(r.displayName),
        notice: await driverApprovalNotice(this.db, r.userId, r.approvalStatus),
      })),
    );
  }
}

export type ProvisionCarrierResult =
  | {
      outcome: 'created' | 'unchanged';
      userId: string;
      carrierId: string;
      legalName: string;
    }
  | { outcome: 'carrier_not_found' }
  | { outcome: 'role_taken'; role: UserRole }
  | { outcome: 'linked_elsewhere' };

/**
 * The one writer of `carrier_users` (#323): gives a phone a `carrier` login
 * for the carrier with this register number. Used by `provision:carrier`.
 *
 * Never changes a role: a phone whose user has another role is refused (one
 * phone, one role; a sole trader who also drives uses a second phone), and a
 * phone already linked to another carrier is refused, not relinked.
 */
export async function provisionCarrierLogin(
  db: Db,
  input: { phone: string; registerNumber: string; displayName?: string },
): Promise<ProvisionCarrierResult> {
  return db.transaction(async (tx) => {
    const [carrier] = await tx
      .select({ id: carriers.id, legalName: carriers.legalName })
      .from(carriers)
      .where(eq(carriers.registerNumber, input.registerNumber))
      .limit(1);
    if (!carrier) return { outcome: 'carrier_not_found' } as const;

    const [existing] = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.phone, input.phone))
      .limit(1);
    if (existing && existing.role !== 'carrier')
      return { outcome: 'role_taken', role: existing.role } as const;

    const user =
      existing ??
      (
        await tx
          .insert(users)
          .values({
            phone: input.phone,
            role: 'carrier',
            displayName: input.displayName ?? null,
          })
          .returning({ id: users.id })
      )[0]!;

    const [link] = await tx
      .select({ carrierId: carrierUsers.carrierId })
      .from(carrierUsers)
      .where(eq(carrierUsers.userId, user.id))
      .limit(1);
    if (link && link.carrierId !== carrier.id)
      return { outcome: 'linked_elsewhere' } as const;
    if (!link)
      await tx
        .insert(carrierUsers)
        .values({ userId: user.id, carrierId: carrier.id });

    return {
      outcome: link ? 'unchanged' : 'created',
      userId: user.id,
      carrierId: carrier.id,
      legalName: carrier.legalName,
    } as const;
  });
}
