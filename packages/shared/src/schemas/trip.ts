import { z } from 'zod';
import { fareSplitSchema } from '../commission';
import { nonNegativeCentsSchema } from '../money';
import { RIDE_REASON_CODES } from '../reasons';
import { TRIP_STATUSES } from '../trip-status';

/**
 * One past trip of one driver (#322). Carries no rider name, phone or note,
 * and no address: the list shows an area. No acceptance or decline rate or
 * count belongs on any shape here.
 */
export const tripSchema = z.object({
  /** The driver's own offer id: one driver can have two trips on one ride. */
  id: z.string().uuid(),
  /** When the offer was sent, in the business day's timezone. Display only. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  status: z.enum(TRIP_STATUSES),
  /** Only on a `refused` trip; `null` when the driver gave none. */
  reasonCode: z.enum(RIDE_REASON_CODES).nullable(),
  /** The pickup's zone name; `null` when no zone was recorded on the ride. */
  pickupArea: z.string().min(1).nullable(),
  /** The full ride fare before commission; the quoted one unless `provided`. */
  fareCents: nonNegativeCentsSchema,
});
export type Trip = z.infer<typeof tripSchema>;

/** `GET /drivers/me/trips`, newest first. */
export const tripPageSchema = z.object({
  trips: z.array(tripSchema),
  /** Pass as `before` for the next page; `null` on the last. Never infer it from the row count. */
  nextBefore: z.string().uuid().nullable(),
});
export type TripPage = z.infer<typeof tripPageSchema>;

export const tripListQuerySchema = z.object({
  before: z.string().uuid().optional(),
});
export type TripListQuery = z.infer<typeof tripListQuerySchema>;

/** `GET /drivers/me/trips/:tripId`. The addresses are the ones the offer showed. */
export const tripDetailSchema = tripSchema.extend({
  pickup: z.string().min(1),
  destination: z.string().min(1),
  /** Only on a `provided` trip: nothing was earned on any other. */
  split: fareSplitSchema.nullable(),
});
export type TripDetail = z.infer<typeof tripDetailSchema>;
