import { z } from 'zod';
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

/** `GET /admin/drivers/:id` — the summary plus the profile, licence data and full vehicles. */
export const adminDriverDetailSchema = adminDriverSummarySchema.extend({
  profile: driverProfileSchema,
  vehicles: z.array(vehicleSchema),
  /** Says whether a person code is stored, never the code (#319). */
  licence: adminDriverLicenceSchema.nullable().default(null),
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

/** `PUT /admin/drivers/:id/approval`. */
export const driverApprovalUpdateSchema = z.object({
  status: z.enum(DRIVER_APPROVAL_STATUSES),
});
export type DriverApprovalUpdate = z.infer<typeof driverApprovalUpdateSchema>;

/**
 * `PATCH /admin/vehicles/:id`. Unlike the driver's `vehicleUpdateSchema`, this
 * one carries `category` (the pricing tier) and, since #319, the carrier link,
 * the wheelchair flag and the licence card: all the admin's to set. The card
 * is an entry replaced whole; the server stamps its provenance. `null` clears
 * the link or the card.
 */
export const adminVehicleUpdateSchema = vehicleSchema
  .omit({ id: true, driverId: true, licenceCard: true })
  .extend({ licenceCard: licenceEntrySchema.nullable() })
  .partial()
  .refine(nonEmpty, { message: 'empty update' });
export type AdminVehicleUpdate = z.infer<typeof adminVehicleUpdateSchema>;
