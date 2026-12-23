import { Module } from '@nestjs/common';
import { CarriersController } from './carriers.controller';
import { CarriersRepository } from './carriers.repository';
import { CarriersService } from './carriers.service';

/** Carrier records (#319, K3). Injects nothing but the global DRIZZLE. */
@Module({
  controllers: [CarriersController],
  providers: [CarriersService, CarriersRepository],
})
export class CarriersModule {}
