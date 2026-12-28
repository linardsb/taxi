import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  addressPointSchema,
  DRIVER_IDENTITY_VISIBLE_STATUSES,
  isInStatusSet,
  readDisplayName,
  tripCardSchema,
  type TripCard,
} from '@taxi/shared';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { PlatformConfigService } from '../platform-config';
import { TariffRepository } from '../pricing';
import { assertRequestNotErased } from '../privacy';
import { TripCardRepository } from './trip-card.repository';

@Injectable()
export class TripCardService {
  constructor(
    private readonly tripCards: TripCardRepository,
    private readonly tariffs: TariffRepository,
    private readonly platformConfig: PlatformConfigService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /**
   * A missing ride, another rider's and one never priced are the same 404. An
   * erased ride is 410 `ride_erased`, checked before its addresses are parsed.
   */
  async forRider(riderId: string, rideId: string): Promise<TripCard> {
    const row = await this.tripCards.find(rideId);
    if (!row || row.riderId !== riderId || row.totalCents === null) {
      throw new NotFoundException('ride_not_found');
    }
    assertRequestNotErased(row.request);
    const request = row.request as { pickup: unknown; destination: unknown };

    const cityId = this.env.DEFAULT_CITY_ID;
    const [rates, config] = await Promise.all([
      this.tariffs.forCategory(cityId, row.category),
      this.platformConfig.forCity(cityId),
    ]);

    return tripCardSchema.parse({
      pickup: addressPointSchema.parse(request.pickup).address,
      destination: addressPointSchema.parse(request.destination).address,
      totalCents: row.totalCents,
      rates,
      complaintsEmail: config.complaintsEmail,
      // By status, not by `driverId`: a cancelled ride keeps its driver's id.
      assigned: isInStatusSet(DRIVER_IDENTITY_VISIBLE_STATUSES, row.status)
        ? {
            driverId: row.driverId,
            carrierName: row.carrierName,
            carrierRegisterNumber: row.carrierRegisterNumber,
            driverName: readDisplayName(row.driverName),
            driverPhotoUrl: row.driverPhotoUrl,
            driverRegisterNumber: row.driverRegisterNumber,
            plate: row.plate,
          }
        : null,
    });
  }
}
