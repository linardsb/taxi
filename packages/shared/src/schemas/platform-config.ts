import { z } from 'zod';
import { DISPATCH_MODES } from '../enums';
import { commissionPctSchema, nonNegativeCentsSchema } from '../money';
import { phoneSchema } from './user';

/**
 * The per-city knobs the platform runs on. One row per city; #6 owns the table
 * and its seed, #20 edits it from the admin panel.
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
  hourlyGuaranteeCents: nonNegativeCentsSchema.nullable().default(null),
  weeklyGuaranteeCents: nonNegativeCentsSchema.nullable().default(null),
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
  driverDebtLimitCents: nonNegativeCentsSchema,
  /** Fallback when a geozone does not set `queueModeEnabled` (dispatch-strategies.md). */
  defaultDispatchMode: z.enum(DISPATCH_MODES).default('auto_match'),
  /** How long a driver has to accept before the cascade re-offers (`offered → requested`). */
  offerTimeoutSeconds: z.number().int().positive().default(20),
  /** Unclaimed-order alert threshold to Dina's board (S9-4). */
  unclaimedAlertSeconds: z.number().int().positive().default(60),
  /**
   * The number the tracking page's "call dispatch" button dials (#63).
   * CONFIG, NOT CONSTANT — no zod default, seeded by the db workspace,
   * admin-editable via #20.
   */
  dispatchPhone: phoneSchema,
  /**
   * Where riders send complaints (#326), shown in the rider app's rules sheet.
   * CONFIG, NOT CONSTANT — no zod default; the seed holds a placeholder until
   * the pilot has a real address.
   */
  complaintsEmail: z.string().email(),
  updatedAt: z.coerce.date(),
});
export type PlatformConfig = z.infer<typeof platformConfigSchema>;
