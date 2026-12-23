import { z } from 'zod';
import { LICENCE_VERIFICATIONS } from '../enums';

/**
 * THE meaning of a licence expiry (#319), for every reader: a calendar date
 * (`YYYY-MM-DD`) in Europe/Riga, and the LAST day the licence is valid. It is
 * never a timestamp, so no timezone conversion applies to it.
 *
 * The year floor exists because `.date()` accepts year 0000, which Postgres
 * refuses.
 */
export const licenceExpirySchema = z
  .string()
  .date()
  .refine((d) => d >= '2000-01-01', { message: 'expiry before 2000' });

/**
 * A licence as an admin enters it: replaced whole, so the provenance the
 * server stamps beside it always describes these values.
 */
export const licenceEntrySchema = z.object({
  number: z.string().trim().min(1).max(50),
  expiresOn: licenceExpirySchema,
  documentRef: z.string().trim().min(1).max(200),
});
export type LicenceEntry = z.infer<typeof licenceEntrySchema>;

/** A stored licence: the entry plus how it was verified (server-set, never from a body). */
export const licenceSchema = licenceEntrySchema.extend({
  verifiedBy: z.enum(LICENCE_VERIFICATIONS),
});
export type Licence = z.infer<typeof licenceSchema>;

/**
 * A person code or VID taxpayer code (#319, VID's `DriversPersonCode`): 11 or
 * 12 characters, kept as entered, hyphen included. VID documents only the
 * length, so nothing stricter is refused here.
 *
 * The message is fixed text: a validation error must never repeat the value.
 */
export const personCodeSchema = z
  .string()
  .trim()
  .regex(/^\S{11,12}$/, 'person code is 11 or 12 characters');

/**
 * A driver's licence data as an admin enters it (#319). `personCode` is
 * optional because an admin cannot read the stored one back to re-send it:
 * absent keeps it.
 */
export const driverLicenceEntrySchema = z.object({
  /** The taxi-driver register number (MK 541 p. 8.2). */
  registerNumber: z.string().trim().min(1).max(50),
  personCode: personCodeSchema.optional(),
  documentRef: z.string().trim().min(1).max(200),
});
export type DriverLicenceEntry = z.infer<typeof driverLicenceEntrySchema>;

/** What an admin reads back: whether a person code is stored, never the code. */
export const adminDriverLicenceSchema = driverLicenceEntrySchema
  .omit({ personCode: true })
  .extend({
    verifiedBy: z.enum(LICENCE_VERIFICATIONS),
    hasPersonCode: z.boolean(),
  });
export type AdminDriverLicence = z.infer<typeof adminDriverLicenceSchema>;

/**
 * What the driver reads about themselves: the ONLY response that carries the
 * person code. `null` when none is stored, or when the stored one cannot be
 * decrypted with the current key.
 */
export const ownDriverLicenceSchema = z.object({
  registerNumber: z.string(),
  personCode: z.string().nullable(),
});
export type OwnDriverLicence = z.infer<typeof ownDriverLicenceSchema>;
