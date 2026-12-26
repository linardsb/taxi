import { Body, ConflictException, Controller, Get, Post } from '@nestjs/common';
import {
  carrierDriverCreateSchema,
  type Carrier,
  type CarrierDriver,
  type CarrierDriverCreate,
} from '@taxi/shared';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { CarrierPortalRepository } from './carrier-portal.repository';
import {
  CarrierScoped,
  CurrentCarrier,
  type CarrierScope,
} from './carrier-scope';

/**
 * The carrier portal (#323): a carrier reads its own records and adds its
 * drivers, scoped by the token's user, never by an id in the request. Every route here is
 * `@CarrierScoped()` (class level) and needs a probe in
 * `carrier-portal.integration.spec.ts`'s `CASES`, or that spec fails.
 */
@Controller('carrier')
@CarrierScoped()
export class CarrierPortalController {
  constructor(private readonly repo: CarrierPortalRepository) {}

  @Get('me')
  me(@CurrentCarrier() scope: CarrierScope): Promise<Carrier> {
    return this.repo.own(scope);
  }

  @Get('drivers')
  drivers(@CurrentCarrier() scope: CarrierScope): Promise<CarrierDriver[]> {
    return this.repo.drivers(scope);
  }

  /** 409 `phone_taken`, never 403: the web client signs out on 401/403. */
  @Post('drivers')
  async addDriver(
    @CurrentCarrier() scope: CarrierScope,
    @Body(new ZodValidationPipe(carrierDriverCreateSchema))
    body: CarrierDriverCreate,
  ): Promise<CarrierDriver> {
    const driver = await this.repo.addDriver(scope, body);
    if (driver === 'phone_taken') throw new ConflictException('phone_taken');
    return driver;
  }
}
