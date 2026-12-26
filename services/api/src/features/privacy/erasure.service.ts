import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { erasureRequests, rides, users, type Db } from '@taxi/db';
import { isTerminal, RIDE_STATUSES } from '@taxi/shared';
import { and, eq, notInArray } from 'drizzle-orm';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { DRIZZLE } from '../../common/db/db.module';
import { eraseRider } from './erase-rider';

const TERMINAL_STATUSES = RIDE_STATUSES.filter(isTerminal);

export interface ErasureResult {
  userId: string;
  erasedAt: Date;
  addressesErased: boolean;
  ridesErased: number;
  cashRidesSkipped: number;
}

/**
 * A rider's erasure on an admin's request (#320, GDPR art. 17). One
 * transaction, holding the rider's `users` row, so a ride booked meanwhile
 * cannot slip past the open-ride check.
 */
@Injectable()
export class ErasureService {
  private readonly logger = new Logger(ErasureService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async erase(userId: string): Promise<ErasureResult> {
    const result = await this.db.transaction(async (tx) => {
      const [user] = await tx
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (!user) throw new NotFoundException('rider_not_found');
      if (user.role !== 'rider') throw new ConflictException('not_a_rider');

      const [open] = await tx
        .select({ id: rides.id })
        .from(rides)
        .where(
          and(
            eq(rides.riderId, userId),
            notInArray(rides.status, TERMINAL_STATUSES),
          ),
        )
        .limit(1);
      if (open) throw new ConflictException('rider_has_open_ride');

      const counts = await eraseRider(tx, userId, {
        eraseAddresses: this.env.ERASE_ADDRESSES,
      });
      // Read back, so a repeat erasure reports the first one's time and flag.
      const [row] = await tx
        .select()
        .from(erasureRequests)
        .where(eq(erasureRequests.userId, userId));
      return {
        userId,
        erasedAt: row!.erasedAt,
        addressesErased: row!.addressesErased,
        ridesErased: counts.ridesErased,
        cashRidesSkipped: counts.cashRidesSkipped,
      };
    });
    this.logger.log({
      event: 'privacy.erasure.erase_completed',
      userId,
      ridesErased: result.ridesErased,
      cashRidesSkipped: result.cashRidesSkipped,
      at: new Date().toISOString(),
    });
    return result;
  }
}
