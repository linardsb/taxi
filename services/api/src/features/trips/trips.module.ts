import { Module } from '@nestjs/common';
import { TripsController } from './trips.controller';
import { TripsRepository } from './trips.repository';

/** No `imports`: `DbModule` is `@Global()`, so `DRIZZLE` resolves without one. */
@Module({
  controllers: [TripsController],
  providers: [TripsRepository],
  exports: [TripsRepository],
})
export class TripsModule {}
