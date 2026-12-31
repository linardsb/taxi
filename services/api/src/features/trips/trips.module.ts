import { Module } from '@nestjs/common';
import { AdminTripsController } from './admin-trips.controller';
import { RiderTripsController } from './rider-trips.controller';
import { TripsController } from './trips.controller';
import { TripsRepository } from './trips.repository';

/** No `imports`: `DbModule` is `@Global()`, so `DRIZZLE` resolves without one. */
@Module({
  controllers: [TripsController, RiderTripsController, AdminTripsController],
  providers: [TripsRepository],
  exports: [TripsRepository],
})
export class TripsModule {}
