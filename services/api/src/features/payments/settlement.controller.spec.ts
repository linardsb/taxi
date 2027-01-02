import { ForbiddenException } from '@nestjs/common';
import type { JwtClaims, UserRole } from '@taxi/shared';
import { SettlementController } from './settlement.controller';
import type { SettlementService } from './settlement.service';

const RIDE_ID = 'r0000000-0000-4000-8000-000000000001';
const USER_ID = 'd0000000-0000-4000-8000-000000000001';

const claims = (role: UserRole): JwtClaims => ({
  sub: USER_ID,
  role,
  iat: 0,
  exp: 0,
});

const build = () => {
  const settled: { rideId: string; actor: string; actorId: string }[] = [];
  const settlement = {
    settle: (input: { rideId: string; actor: string; actorId: string }) => {
      settled.push(input);
      return Promise.resolve({ ride: { id: input.rideId } });
    },
  } as unknown as SettlementService;

  return { settled, controller: new SettlementController(settlement) };
};

/**
 * The mapping layer only — `RolesGuard` is tested generically by its own spec,
 * and `payments.integration.spec.ts` pins the route's decorator list at HTTP
 * level for four of the five roles: `rider` refused with `insufficient_role`,
 * `driver` on the rest, and `dispatcher`/`admin` each settling a ride they do
 * not own. `carrier` is refused there by `carrier-portal.integration.spec.ts`'s
 * route sweep. What is left, and what this file covers, is where a role lands
 * ONCE it gets past the guard.
 */
describe('SettlementController.settle role mapping', () => {
  it.each([
    ['driver', 'driver'],
    ['dispatcher', 'dispatcher'],
    // NOT collapsed into `dispatcher`: the settlement log is an audit trail that
    // should say which of them actually acted.
    ['admin', 'admin'],
  ] as [UserRole, string][])(
    'passes a %s through as actor %s (expected)',
    async (role, actor) => {
      const { controller, settled } = build();

      await controller.settle(claims(role), RIDE_ID);

      expect(settled).toEqual([{ rideId: RIDE_ID, actor, actorId: USER_ID }]);
    },
  );

  it('refuses a rider instead of silently granting dispatcher override (failure)', () => {
    // THE REGRESSION THIS FILE EXISTS FOR. The ternary chain this replaced ended
    // in `: 'dispatcher'`, so a rider reaching here — which is one edit to
    // `@Roles` away — became the actor that BYPASSES the ownership check in
    // `SettlementService.settle`. Full override on any ride in the platform,
    // with no compile error at any point.
    const { controller, settled } = build();

    // SYNCHRONOUS, not `rejects`: `settle` is not `async`, so the refusal throws
    // during the call rather than on the promise it would otherwise return —
    // which is the point, since nothing downstream ever runs.
    expect(() => controller.settle(claims('rider'), RIDE_ID)).toThrow(
      ForbiddenException,
    );
    expect(settled).toEqual([]);
  });

  it("refuses a carrier: it never moves a ride's money (failure — #323)", () => {
    const { controller, settled } = build();

    expect(() => controller.settle(claims('carrier'), RIDE_ID)).toThrow(
      ForbiddenException,
    );
    expect(settled).toEqual([]);
  });

  it('refuses a role outside USER_ROLES rather than passing undefined on (failure)', () => {
    // The `undefined` arm, which `actor === null` used to let through. An
    // unmapped role indexes `SETTLEMENT_ACTORS` to `undefined`, and
    // `settle({ actor: undefined })` fails `input.actor === 'driver'` — SKIPPING
    // the ownership check, the exact override the `null` arm exists to refuse.
    //
    // Forged past the type system on purpose: `jwtClaimsSchema.parse` in the
    // auth slice makes this unreachable through a real token. That is the point
    // — the docblock above claims this route fails closed, and until this test
    // the property lived in another slice's zod enum, not here.
    const { controller, settled } = build();
    const unmapped = { sub: USER_ID, role: 'auditor', iat: 0, exp: 0 };

    expect(() =>
      controller.settle(unmapped as unknown as JwtClaims, RIDE_ID),
    ).toThrow(ForbiddenException);
    expect(settled).toEqual([]);
  });
});

/**
 * #17 Q1: the settle response carries no `trackingToken`, for any of the three
 * roles that may settle. The stub hands back a ride WITH a token, so the key's
 * absence is the controller's doing; asserted on the raw return, since nothing
 * between here and the wire parses it.
 */
describe('SettlementController.settle response (#17 Q1)', () => {
  const TOKEN = 'aaaaaaaaaaaaaaaa';
  const withToken = (trackingToken: string | null) => {
    const settlement = {
      settle: (input: { rideId: string }) =>
        Promise.resolve({
          ride: { id: input.rideId, status: 'settled', trackingToken },
        }),
    } as unknown as SettlementService;
    return new SettlementController(settlement);
  };

  it.each(['dispatcher', 'admin'] as UserRole[])(
    'gives a %s the settled ride without its tracking token (expected)',
    async (role) => {
      const { ride } = await withToken(TOKEN).settle(claims(role), RIDE_ID);

      expect(ride).not.toHaveProperty('trackingToken');
      expect(JSON.stringify(ride)).not.toContain(TOKEN);
      expect(ride).toEqual({ id: RIDE_ID, status: 'settled' });
    },
  );

  it('gives the driver the same, the role the ruling is for (failure — a leak to the driver)', async () => {
    const { ride } = await withToken(TOKEN).settle(claims('driver'), RIDE_ID);

    expect(ride).not.toHaveProperty('trackingToken');
  });

  it('drops a null token too, so the key is never on the wire (edge — a legacy ride)', async () => {
    const { ride } = await withToken(null).settle(claims('admin'), RIDE_ID);

    expect(ride).not.toHaveProperty('trackingToken');
    expect(ride).toEqual({ id: RIDE_ID, status: 'settled' });
  });
});
