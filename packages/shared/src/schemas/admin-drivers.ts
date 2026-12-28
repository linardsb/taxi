import { z } from 'zod';
import { APPROVAL_DECISIONS, APPROVAL_REASON_CODES } from '../approval';
import {
  DRIVER_APPROVAL_STATUSES,
  DRIVER_STATUSES,
  RIDE_CATEGORIES,
} from '../enums';
import { commissionPctSchema } from '../money';
import { driverProfileSchema, driverProfileUpdateFieldsSchema } from './driver';
import {
  adminDriverLicenceSchema,
  driverLicenceEntrySchema,
  licenceEntrySchema,
} from './licence';
import { displayNameSchema, phoneSchema } from './user';
import { vehicleSchema } from './vehicle';

// The admin panel's driver review contract (#20). Every route that serves or
// accepts these is `@Roles('admin')` only — which is why the summary carries
// the FULL phone: the admin calls the driver to vet them.

const nonEmpty = (v: object) => Object.keys(v).length > 0;

/** `GET /admin/drivers?approval=` — absent lists every driver. */
export const adminDriverListQuerySchema = z.object({
  approval: z.enum(DRIVER_APPROVAL_STATUSES).optional(),
});
export type AdminDriverListQuery = z.infer<typeof adminDriverListQuerySchema>;

/** One row of the review list: enough to decide without opening the driver. */
export const adminDriverSummarySchema = z.object({
  userId: z.string().uuid(),
  displayName: z.string().nullable(),
  phone: phoneSchema,
  approvalStatus: z.enum(DRIVER_APPROVAL_STATUSES),
  status: z.enum(DRIVER_STATUSES),
  /** When the driver signed up (`users.created_at`). */
  createdAt: z.coerce.date(),
  vehicles: z.array(
    z.object({ plate: z.string(), category: z.enum(RIDE_CATEGORIES) }),
  ),
});
export type AdminDriverSummary = z.infer<typeof adminDriverSummarySchema>;

/** One recorded decision about a driver or car (#319, #323), as an admin reads it back. */
export const adminDriverDecisionSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(APPROVAL_DECISIONS),
  reasonCode: z.enum(APPROVAL_REASON_CODES),
  /** The deciding admin's note, or `null` when they wrote none. */
  reasonText: z.string().nullable(),
  /**
   * The actor's current display name; `null` when they have none. The actor is
   * the deciding admin, or the driver on a `review_requested` entry (#322).
   */
  actorName: z.string().nullable(),
  decidedAt: z.coerce.date(),
});
export type AdminDriverDecision = z.infer<typeof adminDriverDecisionSchema>;

/**
 * A car as an admin reads it (#323): the car plus the decisions about it,
 * newest first by `seq`. `vehicleApprovalStatus` derives its status from the
 * first. No default, for the reason given on the driver's `decisions` below.
 */
export const adminVehicleSchema = vehicleSchema.extend({
  decisions: z.array(adminDriverDecisionSchema),
});
export type AdminVehicle = z.infer<typeof adminVehicleSchema>;

/**
 * One row of `GET /admin/vehicles/pending` (#391): a car in service that waits
 * for an admin's decision. The api's `vehicleStanding` decides which cars those
 * are; `vehicleApprovalStatus` does not, because it reads decisions alone.
 */
export const adminPendingVehicleSchema = z.object({
  vehicleId: z.string().uuid(),
  plate: z.string(),
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  /** The carrier the car is linked to; `null` when an admin unlinked it. */
  carrierName: z.string().nullable(),
  driverId: z.string().uuid(),
  /** `null` when the driver has no display name. */
  driverName: z.string().nullable(),
  /** `null` for a car added before migration 0038, which stored no date. */
  createdAt: z.coerce.date().nullable(),
});
export type AdminPendingVehicle = z.infer<typeof adminPendingVehicleSchema>;

/** `GET /admin/drivers/:id` — the summary plus the profile, licence data, full vehicles and decisions. */
export const adminDriverDetailSchema = adminDriverSummarySchema.extend({
  profile: driverProfileSchema,
  vehicles: z.array(adminVehicleSchema),
  /** Says whether a person code is stored, never the code (#319). */
  licence: adminDriverLicenceSchema.nullable().default(null),
  /**
   * Newest first by the record's `seq`; never re-sort by time. Empty for a
   * driver approved before decisions were recorded. No default: a response
   * without the field must fail, not read as "no decisions".
   */
  decisions: z.array(adminDriverDecisionSchema),
});
export type AdminDriverDetail = z.infer<typeof adminDriverDetailSchema>;

/**
 * `PATCH /admin/drivers/:id`. The driver's own fields plus the four only an
 * admin writes. `commissionPctOverride: null` CLEARS the override (platform
 * base applies), `carrierId: null` unlinks the carrier and `licence: null`
 * clears the licence data, person code included (#319); each is distinct from
 * absent (leave it alone) — the repository writes the column only when the key
 * is not `undefined`. The licence is an entry replaced whole, except that an
 * absent `personCode` keeps the stored one; the server stamps its provenance.
 */
export const adminDriverUpdateSchema = driverProfileUpdateFieldsSchema
  .extend({
    displayName: displayNameSchema.optional(),
    commissionPctOverride: commissionPctSchema.nullable().optional(),
    carrierId: z.string().uuid().nullable().optional(),
    licence: driverLicenceEntrySchema.nullable().optional(),
  })
  .refine(nonEmpty, { message: 'empty update' });
export type AdminDriverUpdate = z.infer<typeof adminDriverUpdateSchema>;

/**
 * `PATCH /admin/vehicles/:id`. Unlike the driver's `vehicleUpdateSchema`, this
 * one carries `category` (the pricing tier) and, since #319, the carrier link,
 * the wheelchair flag and the licence card: all the admin's to set. The card
 * is an entry replaced whole; the server stamps its provenance. `null` clears
 * the link or the card.
 *
 * `expectedPlate` is the plate the car had when the admin filled in the card.
 * The api refuses the card with 409 `plate_changed` when the car's plate is
 * another by then: a card belongs to one plate, and the driver can change the
 * plate while the admin's page is open (#323).
 */
export const adminVehicleUpdateSchema = vehicleSchema
  .omit({ id: true, driverId: true, licenceCard: true })
  .extend({
    licenceCard: licenceEntrySchema
      .extend({ expectedPlate: vehicleSchema.shape.plate.optional() })
      .nullable(),
  })
  .partial()
  .refine(nonEmpty, { message: 'empty update' });
export type AdminVehicleUpdate = z.infer<typeof adminVehicleUpdateSchema>;
