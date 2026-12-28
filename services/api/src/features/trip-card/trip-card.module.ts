import { Module } from '@nestjs/common';
import { PlatformConfigModule } from '../platform-config';
import { PricingModule } from '../pricing';
import { TripCardController } from './trip-card.controller';
import { TripCardRepository } from './trip-card.repository';
import { TripCardService } from './trip-card.service';

@Module({
  imports: [PricingModule, PlatformConfigModule],
  controllers: [TripCardController],
  providers: [TripCardRepository, TripCardService],
  exports: [TripCardService],
})
export class TripCardModule {}
