import { Controller, Get } from '@nestjs/common';
import type { Carrier } from '@taxi/shared';
import { CarrierPortalRepository } from './carrier-portal.repository';
import {
  CarrierScoped,
  CurrentCarrier,
  type CarrierScope,
} from './carrier-scope';

/**
 * The carrier portal (#323): a carrier reads its own records, scoped by the
 * token's user, never by an id in the request. Every route here is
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
}
