import { Module } from '@nestjs/common';
import { TripsModule } from '../trips';
import { CarriersController } from './carriers.controller';
import { CarriersRepository } from './carriers.repository';
import { CarriersService } from './carriers.service';
import { CarrierPortalController } from './portal/carrier-portal.controller';
import { CarrierPortalRepository } from './portal/carrier-portal.repository';
import { CarrierScopeGuard } from './portal/carrier-scope';

/**
 * Carrier records (#319, K3) and the carrier portal (#323, K4). Injects the
 * global DRIZZLE, and `TripsRepository` for the portal's trips.
 */
@Module({
  imports: [TripsModule],
  controllers: [CarriersController, CarrierPortalController],
  providers: [
    CarriersService,
    CarriersRepository,
    CarrierPortalRepository,
    CarrierScopeGuard,
  ],
})
export class CarriersModule {}
