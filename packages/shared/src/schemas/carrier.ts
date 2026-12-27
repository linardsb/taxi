import { z } from 'zod';
import {
  CARRIER_STATUSES,
  CARRIER_VEHICLE_STATUSES,
  DRIVER_APPROVAL_STATUSES,
  LICENCE_STATES,
  VAT_STATUSES,
} from '../enums';
import { driverApprovalNoticeSchema } from './driver';
import {
  driverLicenceEntrySchema,
  licenceEntrySchema,
  licenceSchema,
} from './licence';
import { displayNameSchema, phoneSchema } from './user';
import { vehicleCreateSchema } from './vehicle';

// The licensed carrier a trip is provided by (#319, architecture K3). Every
// route that serves or accepts these is `@Roles('admin')` only, except the
// carrier portal's (#323), which serves a carrier its own: `GET /carrier/me`,
// its drivers, its cars and its licences (`GET /carrier/licences`) below.

/** A carrier, as the admin reads it. The payout account reference is not on the wire. */
export const carrierSchema = z.object({
  id: z.string().uuid(),
  legalName: z.string().trim().min(1).max(200),
  /** VID `CarriersTaxpayerCode`: a string of exactly 11 characters. */
  registerNumber: z
    .string()
    .trim()
    .regex(/^\S{11}$/, { message: 'register number is 11 characters' }),
  vatStatus: z.enum(VAT_STATUSES),
  status: z.enum(CARRIER_STATUSES),
  licence: licenceSchema,
  createdAt: z.coerce.date(),
});
export type Carrier = z.infer<typeof carrierSchema>;

/**
 * `POST /admin/carriers`. No `status` (a new carrier is `pending` and only an
 * approval decision moves it) and no `verifiedBy` (the server stamps it).
 * Unknown keys are stripped, not refused.
 */
export const carrierCreateSchema = carrierSchema
  .pick({ legalName: true, registerNumber: true, vatStatus: true })
  .extend({ licence: licenceEntrySchema });
export type CarrierCreate = z.infer<typeof carrierCreateSchema>;

/** `PATCH /admin/carriers/:id`. A body of only `status` strips to `{}` and is refused as empty. */
export const carrierUpdateSchema = carrierCreateSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty update' });
export type CarrierUpdate = z.infer<typeof carrierUpdateSchema>;

/**
 * `POST /carrier/drivers` (#323): a carrier adds a driver. No person code (it
 * stays on the admin's path) and no `carrierId` (the token's carrier is the
 * one written). Unknown keys are stripped, not refused.
 */
export const carrierDriverCreateSchema = driverLicenceEntrySchema
  .omit({ personCode: true })
  .extend({ displayName: displayNameSchema, phone: phoneSchema });
export type CarrierDriverCreate = z.infer<typeof carrierDriverCreateSchema>;

/**
 * One of the carrier's drivers, as `GET /carrier/drivers` serves it. The phone
 * is the carrier's own entry. `notice` is what the driver is told of the
 * admin's decision, `null` unless the driver is rejected or suspended.
 */
export const carrierDriverSchema = z.object({
  userId: z.string().uuid(),
  displayName: z.string().nullable(),
  phone: phoneSchema,
  approvalStatus: z.enum(DRIVER_APPROVAL_STATUSES),
  registerNumber: z.string().nullable(),
  notice: driverApprovalNoticeSchema.nullable(),
});
export type CarrierDriver = z.infer<typeof carrierDriverSchema>;

/**
 * `POST /carrier/vehicles` (#323): a carrier adds a car, with its licence
 * card, for one of its own drivers. No `carrierId` (the token's carrier is the
 * one written), no `category` and no `verifiedBy`. Unknown keys are stripped,
 * not refused.
 */
export const carrierVehicleCreateSchema = vehicleCreateSchema.extend({
  driverId: z.string().uuid(),
  licenceCard: licenceEntrySchema,
});
export type CarrierVehicleCreate = z.infer<typeof carrierVehicleCreateSchema>;

/**
 * One of the carrier's cars in service, as `GET /carrier/vehicles` serves it.
 * `driverName` is `null` for a driver with no name and for one who is not this
 * carrier's. `reason` is the admin's, `null` unless the car is rejected.
 */
export const carrierVehicleSchema = z.object({
  vehicleId: z.string().uuid(),
  plate: z.string(),
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  driverName: z.string().nullable(),
  status: z.enum(CARRIER_VEHICLE_STATUSES),
  reason: driverApprovalNoticeSchema.shape.reason,
});
export type CarrierVehicle = z.infer<typeof carrierVehicleSchema>;

/** One licence on the carrier's expiry list, with its state today. */
const licenceExpiryRowSchema = z.object({
  number: z.string().nullable(),
  expiresOn: z.string().nullable(),
  state: z.enum(LICENCE_STATES),
});

/**
 * `GET /carrier/licences` (#323): the carrier's own ATD licence and the
 * licence card of each car linked to it, with where the car stands, most
 * urgent first (no card, then the earliest expiry).
 */
export const carrierLicenceListSchema = z.object({
  carrier: licenceExpiryRowSchema,
  vehicles: z.array(
    licenceExpiryRowSchema.extend({
      vehicleId: z.string().uuid(),
      plate: z.string(),
      status: z.enum(CARRIER_VEHICLE_STATUSES),
    }),
  ),
});
export type CarrierLicenceList = z.infer<typeof carrierLicenceListSchema>;
