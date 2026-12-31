import { z } from 'zod';
import { DISPATCH_MODES } from '../enums';
import { commissionPctSchema, nonNegativeCentsSchema } from '../money';
import { phoneSchema } from './user';

/**
 * The most a Postgres `integer` column holds, and every whole-number setting is
 * one. A storage limit, not a business one: a larger number is refused as input
 * instead of failing in the database.
 */
export const PLATFORM_CONFIG_INT_MAX = 2_147_483_647;

/**
 * The per-city knobs the platform runs on. One row per city; #6 owns the table
 * and its first-run seed, the admin edits it at `/admin/config` (#20).
 */
export const platformConfigSchema = z.object({
  id: z.string().uuid(),
  cityId: z.string().uuid(),
  /**
   * Launch value 15 (flat, everyone, no intro promo — Linards 2026-08-03;
   * S2-9 preferred flat 15, 16 was the ceiling). CONFIG, NOT CONSTANT:
   * deliberately has no zod default so every caller must read a real row.
   * The seed lives in #6.
   */
  commissionPct: commissionPctSchema,
  /** Pilot guarantee placeholders — €15/h (S2-9d) and €500/week (S2-10). null = no guarantee in force. */
  hourlyGuaranteeCents: nonNegativeCentsSchema
    .max(PLATFORM_CONFIG_INT_MAX)
    .nullable()
    .default(null),
  weeklyGuaranteeCents: nonNegativeCentsSchema
    .max(PLATFORM_CONFIG_INT_MAX)
    .nullable()
    .default(null),
  /**
   * How much commission a driver may owe before dispatch stops offering them
   * rides. A POSITIVE magnitude of allowed debt: a driver is blocked when
   * `balanceCents < -driverDebtLimitCents`.
   *
   * The limit only applies to debt carried from pre-#317 rides; on
   * card-only every settlement nets the driver up, so a balance only rises
   * (#325 decides the limit's future). Pilot value 5000 (€50), seeded in #6's seed, edited by #20, never a
   * literal.
   *
   * No zod default, for `commissionPct`'s reason: every caller must read a real
   * row.
   */
  driverDebtLimitCents: nonNegativeCentsSchema.max(PLATFORM_CONFIG_INT_MAX),
  /** Fallback when a geozone does not set `queueModeEnabled` (dispatch-strategies.md). */
  defaultDispatchMode: z.enum(DISPATCH_MODES).default('auto_match'),
  /** How long a driver has to accept before the cascade re-offers (`offered → requested`). */
  offerTimeoutSeconds: z
    .number()
    .int()
    .positive()
    .max(PLATFORM_CONFIG_INT_MAX)
    .default(20),
  /** Unclaimed-order alert threshold to Dina's board (S9-4). */
  unclaimedAlertSeconds: z
    .number()
    .int()
    .positive()
    .max(PLATFORM_CONFIG_INT_MAX)
    .default(60),
  /**
   * How long an app ride waits in the pool, from when it last entered it,
   * before the platform cancels it as no driver found (#326; 600 s, Linards,
   * 28 Dec). Phone rides are never cancelled by it.
   */
  noDriverFoundSeconds: z
    .number()
    .int()
    .positive()
    .max(PLATFORM_CONFIG_INT_MAX)
    .default(600),
  /**
   * The number the tracking page's "call dispatch" button dials (#63).
   * CONFIG, NOT CONSTANT — no zod default, seeded by the db workspace,
   * admin-editable via #20.
   */
  dispatchPhone: phoneSchema,
  /**
   * Where riders send complaints (#326), shown in the rider app's rules sheet
   * and on the public tracking page.
   * CONFIG, NOT CONSTANT — no zod default; the seed holds a placeholder until
   * the pilot has a real address.
   */
  complaintsEmail: z.string().email(),
  updatedAt: z.coerce.date(),
});
export type PlatformConfig = z.infer<typeof platformConfigSchema>;

const editable = platformConfigSchema.shape;

/**
 * `PUT /admin/platform-config` (#20): the whole set of settings an admin edits,
 * every field required. The bounds are the row's own. `removeDefault()` is what
 * keeps a missing field an error: with the row's defaults, a body that left out
 * a guarantee would switch it off. Strict, so a body cannot name a city.
 */
export const platformConfigUpdateSchema = z
  .object({
    commissionPct: editable.commissionPct,
    hourlyGuaranteeCents: editable.hourlyGuaranteeCents.removeDefault(),
    weeklyGuaranteeCents: editable.weeklyGuaranteeCents.removeDefault(),
    driverDebtLimitCents: editable.driverDebtLimitCents,
    defaultDispatchMode: editable.defaultDispatchMode.removeDefault(),
    offerTimeoutSeconds: editable.offerTimeoutSeconds.removeDefault(),
    unclaimedAlertSeconds: editable.unclaimedAlertSeconds.removeDefault(),
    noDriverFoundSeconds: editable.noDriverFoundSeconds.removeDefault(),
    dispatchPhone: editable.dispatchPhone,
  })
  .strict();
export type PlatformConfigUpdate = z.infer<typeof platformConfigUpdateSchema>;
