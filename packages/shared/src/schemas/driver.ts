import { z } from 'zod';
import { APPROVAL_REASON_CODES } from '../approval';
import {
  DRIVER_APPROVAL_STATUSES,
  DRIVER_PRESENCE_STATUSES,
  DRIVER_STATUSES,
  LANGUAGES,
} from '../enums';
import {
  centsSchema,
  commissionPctSchema,
  nonNegativeCentsSchema,
} from '../money';
import { ownDriverLicenceSchema } from './licence';
import { vehicleSchema } from './vehicle';

export const driverProfileSchema = z.object({
  userId: z.string().uuid(),
  status: z.enum(DRIVER_STATUSES).default('offline'),
  /**
   * Admin vetting (#20). Required with no default: every producer reads the
   * column, so a profile can never claim `approved` by omission.
   */
  approvalStatus: z.enum(DRIVER_APPROVAL_STATUSES),
  /** Languages the driver speaks — shown as badges to riders (outline: RU/LV/EN/IT…). */
  spokenLanguages: z.array(z.enum(LANGUAGES)).default(['lv']),
  /** Used only for the rider's female-driver preference filter. */
  isFemale: z.boolean().optional(),
  /**
   * The licensed carrier the driver works for (#319, K3). Admin-set only;
   * null for a driver no admin has linked yet.
   */
  carrierId: z.string().uuid().nullable().default(null),
  rating: z.number().min(1).max(5).optional(),
  /** Net balance in cents. Below `-driverDebtLimitCents` blocks new rides; only debt carried from pre-#317 rides can get there, since on card-only a balance only rises (#325). */
  balanceCents: centsSchema.default(0),
  /**
   * Per-driver commission override set by admin (#20) — e.g. Atis's evidenced
   * "0% + hourly guarantee" pilot (S6-7). null = use the platform base.
   * Read by `resolveCommissionPct`.
   */
  commissionPctOverride: commissionPctSchema.nullable().default(null),
});
export type DriverProfile = z.infer<typeof driverProfileSchema>;

/**
 * What a driver may change about their own profile. An ALLOWLIST, not a
 * `.partial()` of the profile: `balanceCents`, `commissionPctOverride`,
 * `rating`, `carrierId` and `status` all live on the profile and none of them are
 * the driver's to write. Unknown keys are stripped by zod; the repository's
 * explicit column list is the second half of the same defence (see the api's
 * auth.repository.ts). The unrefined fields are exported separately because
 * the admin update (#20, `adminDriverUpdateSchema`) extends them: a refined
 * schema is a `ZodEffects`, which has no `.extend`.
 */
export const driverProfileUpdateFieldsSchema = z.object({
  spokenLanguages: z.array(z.enum(LANGUAGES)).min(1).optional(),
  isFemale: z.boolean().optional(),
});

export const driverProfileUpdateSchema = driverProfileUpdateFieldsSchema.refine(
  (p) => Object.keys(p).length > 0,
  { message: 'empty update' },
);
export type DriverProfileUpdate = z.infer<typeof driverProfileUpdateSchema>;

/** Presence toggle. `on_ride` is not a value a driver may send — see DRIVER_PRESENCE_STATUSES. */
export const driverStatusUpdateSchema = z.object({
  status: z.enum(DRIVER_PRESENCE_STATUSES),
});
export type DriverStatusUpdate = z.infer<typeof driverStatusUpdateSchema>;

/**
 * What a rejected or suspended driver is told about the decision (#322, K3).
 * Never carries the deciding admin's name, nor a note beside a named reason.
 */
export const driverApprovalNoticeSchema = z.object({
  /** `null` when no recorded decision led to the driver's present status. */
  reason: z
    .object({
      code: z.enum(APPROVAL_REASON_CODES),
      /** The admin's note, only for an `*_other` code, where it is the reason. */
      text: z.string().nullable(),
    })
    .nullable(),
  /** The driver has asked for a review and nobody has decided since. */
  reviewRequested: z.boolean(),
});
export type DriverApprovalNotice = z.infer<typeof driverApprovalNoticeSchema>;

/** GET /drivers/me — the driver app's whole bootstrap payload in one call. */
export const driverMeSchema = z.object({
  profile: driverProfileSchema,
  vehicles: z.array(vehicleSchema),
  /**
   * The ride this driver is committed to right now, or null (#15). Read from
   * the RIDES table (`ACTIVE_DRIVER_RIDE_STATUSES`), never from
   * `drivers.status`: that column is a derived cache, and the offline-mid-offer
   * accept (#61 chain A) is exactly the case where it lies. This is how a
   * cold-started app lands on the active-ride screen instead of home.
   * `.default(null)` keeps every pre-#15 payload parsing.
   */
  activeRideId: z.string().uuid().nullable().default(null),
  /**
   * The driver's own licence data (#319), person code included. It sits here
   * and not on `driverProfileSchema`, which admins also receive. `null` until
   * an admin records it; the default keeps an older api's payload parsing.
   */
  licence: ownDriverLicenceSchema.nullable().default(null),
  /**
   * The decision notice (#322). `null` unless the driver is rejected or
   * suspended; the default keeps an older api's payload parsing.
   */
  approval: driverApprovalNoticeSchema.nullable().default(null),
});
export type DriverMe = z.infer<typeof driverMeSchema>;

// `expoPushTokenSchema` / `pushTokenUpdateSchema` moved to `schemas/push-token.ts`
// at #17's rider arrival push — a push token belongs to a phone, not to a role,
// and the rider slice registers the same shape. Both still reach every consumer
// through the `@taxi/shared` barrel, so no import moved.

/**
 * GET /drivers/me/earnings/today — the home card (#14). `day` is in the city's
 * timezone (Europe/Riga for the pilot); the api never computes a midnight —
 * Postgres does, so `day` is whatever the query said it was.
 */
export const driverEarningsTodaySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string().min(1),
  earnedCents: nonNegativeCentsSchema,
  rideCount: z.number().int().nonnegative(),
});
export type DriverEarningsToday = z.infer<typeof driverEarningsTodaySchema>;
