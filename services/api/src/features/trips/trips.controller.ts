import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import {
  tripListQuerySchema,
  type JwtClaims,
  type TripDetail,
  type TripListQuery,
  type TripPage,
} from '@taxi/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth';
import { TRIP_HISTORY_DAYS } from './trips.policy';
import { TripsRepository, type DriverTripScope } from './trips.repository';

const ownTrips = (user: JwtClaims): DriverTripScope => ({
  kind: 'driver',
  driverId: user.sub,
  days: TRIP_HISTORY_DAYS,
});

/**
 * The driver's own last 3 months of trips (#322, MK 541 p. 7.4). `me` only:
 * the driver id comes from the JWT, as in `EarningsController`. Another
 * driver's trip answers the same 404 as one that does not exist.
 */
@Controller('drivers/me/trips')
@Roles('driver')
export class TripsController {
  constructor(private readonly trips: TripsRepository) {}

  @Get()
  list(
    @CurrentUser() user: JwtClaims,
    @Query(new ZodValidationPipe(tripListQuerySchema)) query: TripListQuery,
  ): Promise<TripPage> {
    return this.trips.list(ownTrips(user), query.before);
  }

  @Get(':tripId')
  async find(
    @CurrentUser() user: JwtClaims,
    @Param('tripId', ParseUUIDPipe) tripId: string,
  ): Promise<TripDetail> {
    const trip = await this.trips.find(ownTrips(user), tripId);
    if (!trip) throw new NotFoundException('trip_not_found');
    return trip;
  }
}
