import { z } from 'zod';
import { CARRIER_STATUSES, VAT_STATUSES } from '../enums';
import { licenceEntrySchema, licenceSchema } from './licence';

// The licensed carrier a trip is provided by (#319, architecture K3). Every
// route that serves or accepts these is `@Roles('admin')` only, except the
// carrier portal's `GET /carrier/me`, which serves a carrier its own (#323).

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
