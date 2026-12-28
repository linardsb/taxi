import { Inject, Injectable } from '@nestjs/common';
import {
  carriers,
  drivers,
  rideOffers,
  rides,
  users,
  vehicles,
  type Db,
} from '@taxi/db';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from '../../common/db/db.module';

@Injectable()
export class TripCardRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /**
   * One ride with its driver, car and carrier, in ONE statement, so a swap
   * between two reads cannot pair one driver's name with another's plate.
   *
   * Named columns only: a whole `drivers` row carries the encrypted person
   * code. The carrier is the accepted offer's stamp, not the driver's current
   * link; a ride has at most one accepted offer
   * (`DispatchRepository.supersedeAcceptedOffer`). The car is read whether or
   * not it was retired since.
   */
  async find(rideId: string) {
    const [row] = await this.db
      .select({
        riderId: rides.riderId,
        driverId: rides.driverId,
        status: rides.status,
        category: rides.category,
        totalCents: rides.totalCents,
        request: rides.request,
        driverName: users.displayName,
        driverPhotoUrl: drivers.photoUrl,
        driverRegisterNumber: drivers.taxiRegisterNumber,
        plate: vehicles.plate,
        carrierName: carriers.legalName,
        carrierRegisterNumber: carriers.registerNumber,
      })
      .from(rides)
      .leftJoin(drivers, eq(drivers.userId, rides.driverId))
      .leftJoin(users, eq(users.id, drivers.userId))
      .leftJoin(vehicles, eq(vehicles.id, rides.vehicleId))
      .leftJoin(
        rideOffers,
        and(eq(rideOffers.rideId, rides.id), eq(rideOffers.status, 'accepted')),
      )
      .leftJoin(carriers, eq(carriers.id, rideOffers.carrierId))
      .where(eq(rides.id, rideId))
      .limit(1);
    return row;
  }
}
