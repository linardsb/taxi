import { Controller, Get, Query } from '@nestjs/common';
import {
  tripListQuerySchema,
  type JwtClaims,
  type RiderTripPage,
  type TripListQuery,
} from '@taxi/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth';
import { TripsRepository } from './trips.repository';

/**
 * The rider's own past rides that a driver took (#17). `me` only: the rider id
 * comes from the JWT, as in `TripsController`.
 */
@Controller('riders/me/trips')
@Roles('rider')
export class RiderTripsController {
  constructor(private readonly trips: TripsRepository) {}

  @Get()
  list(
    @CurrentUser() user: JwtClaims,
    @Query(new ZodValidationPipe(tripListQuerySchema)) query: TripListQuery,
  ): Promise<RiderTripPage> {
    return this.trips.listForRider(
      { kind: 'rider', riderId: user.sub },
      query.before,
    );
  }
}
