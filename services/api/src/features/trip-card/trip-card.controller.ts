import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import type { JwtClaims, TripCard } from '@taxi/shared';
import { CurrentUser, Roles } from '../auth';
import { TripCardService } from './trip-card.service';

/** The rider's own trip card (#326). The rider id comes from the JWT. */
@Controller('rides')
@Roles('rider')
export class TripCardController {
  constructor(private readonly tripCards: TripCardService) {}

  @Get(':rideId/trip-card')
  find(
    @CurrentUser() user: JwtClaims,
    @Param('rideId', ParseUUIDPipe) rideId: string,
  ): Promise<TripCard> {
    return this.tripCards.forRider(user.sub, rideId);
  }
}
