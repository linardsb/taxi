import { Inject, Injectable } from '@nestjs/common';
import { carriers, carrierUsers, users, type Db } from '@taxi/db';
import type { Carrier, UserRole } from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '../../../common/db/db.module';
import { toCarrier } from '../carriers.repository';
import type { CarrierScope } from './carrier-scope';

/**
 * The carrier portal's reads (#323, K4). Every method but `carrierIdFor`
 * takes a `CarrierScope` first and filters by it: a carrier's drivers, cars
 * and trips (later pieces of #323) are read here too, never by an id from the
 * request. `carrierIdFor` is the scope guard's lookup and nothing else's.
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
