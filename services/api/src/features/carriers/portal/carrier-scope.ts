import {
  applyDecorators,
  createParamDecorator,
  ForbiddenException,
  Injectable,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { JwtClaims } from '@taxi/shared';
import { Roles } from '../../auth';
import { CarrierPortalRepository } from './carrier-portal.repository';

declare const brand: unique symbol;

/**
 * The carrier a request acts for (#323, K4). Branded, and built only by
 * `CarrierScopeGuard` below from the token's user, so an id read from a
 * route's params, query or body cannot reach a scoped repository method
 * without a visible cast.
 */
export type CarrierScope = {
  readonly carrierId: string;
  readonly [brand]: true;
};

type CarrierRequest = { user?: JwtClaims; carrierScope?: CarrierScope };

/**
 * Looks up the token user's carrier in `carrier_users` and puts it on the
 * request. Runs after the global `JwtAuthGuard` and `RolesGuard`, so the
 * `carrier` role is checked before the lookup. A carrier user with no link
 * is refused: there is no carrier to scope to.
 */
@Injectable()
export class CarrierScopeGuard implements CanActivate {
  constructor(private readonly repo: CarrierPortalRepository) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    // Fail closed off HTTP, as `RolesGuard` does.
    if (ctx.getType() !== 'http')
      throw new ForbiddenException('insufficient_role');
    const request = ctx.switchToHttp().getRequest<CarrierRequest>();
    const user = request.user;
    if (!user) throw new ForbiddenException('insufficient_role');
    const carrierId = await this.repo.carrierIdFor(user.sub);
    if (carrierId === undefined)
      throw new ForbiddenException('carrier_not_linked');
    request.carrierScope = { carrierId } as CarrierScope;
    return true;
  }
}

/** The scope `CarrierScopeGuard` put on the request. Only valid on `@CarrierScoped()` routes. */
export const CurrentCarrier = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CarrierScope => {
    const scope = ctx.switchToHttp().getRequest<CarrierRequest>().carrierScope;
    if (!scope) throw new ForbiddenException('carrier_not_linked');
    return scope;
  },
);

/** The one way to declare a carrier route: the `carrier` role, then the scope guard. */
export const CarrierScoped = () =>
  applyDecorators(Roles('carrier'), UseGuards(CarrierScopeGuard));
