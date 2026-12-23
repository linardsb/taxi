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
