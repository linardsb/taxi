import { z } from 'zod';
import { fareSplitSchema } from '../commission';
import { LANGUAGES } from '../enums';
import { nonNegativeCentsSchema } from '../money';
import { RIDE_REASON_CODES } from '../reasons';
import { ACCEPTED_TRIP_STATUSES, TRIP_STATUSES } from '../trip-status';

/**
 * A calendar day, `YYYY-MM-DD`, in the business day's timezone. The round trip
 * through `Date` refuses a day that does not exist (`2026-02-31`), and the
 * lower limit refuses year 0000, which `Date` accepts and Postgres has not:
 * Postgres's `::date` would otherwise turn either into a 500.
 */
export const tripDaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((day) => {
    const date = new Date(`${day}T00:00:00Z`);
    return (
      day >= '0001-01-01' &&
      !Number.isNaN(date.getTime()) &&
      date.toISOString().startsWith(day)
    );
  }, 'invalid_day');

/**
 * One past trip of one driver (#322). Carries no rider name, phone or note,
 * and no address: the list shows an area. No acceptance or decline rate or
 * count belongs on any shape here.
 */
export const tripSchema = z.object({
  /** The driver's own offer id: one driver can have two trips on one ride. */
  id: z.string().uuid(),
  /** When the offer was sent, in the business day's timezone. Display only. */
  day: tripDaySchema,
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

/**
 * One trip on a carrier's list (#323): a driver's trip plus whose it was. The
 * driver's own list never carries these two fields.
 */
export const carrierTripSchema = tripSchema.extend({
  driverId: z.string().uuid(),
  /** `null` when the driver has no name on record. */
  driverName: z.string().min(1).nullable(),
});
export type CarrierTrip = z.infer<typeof carrierTripSchema>;

/** `GET /carrier/trips`, newest first. */
export const carrierTripPageSchema = z.object({
  trips: z.array(carrierTripSchema),
  /** Pass as `before` for the next page; `null` on the last. Never infer it from the row count. */
  nextBefore: z.string().uuid().nullable(),
});
export type CarrierTripPage = z.infer<typeof carrierTripPageSchema>;

/**
 * One trip on the admin's list (#20): a ride a driver accepted, any carrier's,
 * with the carrier's columns plus whose carrier it was and the commission. The
 * fare and the commission are filled only on a `provided` trip, so a summed
 * column counts no quoted fare of a cancelled ride. Never a rider field.
 */
export const adminTripSchema = carrierTripSchema.extend({
  /** `null` on an offer from before migration 0035, which stamped no carrier. */
  carrierName: z.string().min(1).nullable(),
  fareCents: nonNegativeCentsSchema.nullable(),
  /** The amount, not the percentage: fare minus this is the driver's net. */
  commissionCents: nonNegativeCentsSchema.nullable(),
});
export type AdminTrip = z.infer<typeof adminTripSchema>;

/** `GET /admin/trips`, newest first. */
export const adminTripPageSchema = z.object({
  trips: z.array(adminTripSchema),
  /** Pass as `before` for the next page; `null` on the last. Never infer it from the row count. */
  nextBefore: z.string().uuid().nullable(),
});
export type AdminTripPage = z.infer<typeof adminTripPageSchema>;

/**
 * One past ride on the rider's own list (#17): a ride of theirs that a driver
 * took. Never the commission, the driver, a cancel reason or a tracking field.
 */
export const riderTripSchema = tripSchema
  .pick({ id: true, day: true, time: true })
  .extend({
    status: z.enum(ACCEPTED_TRIP_STATUSES),
    pickup: z.string().min(1),
    destination: z.string().min(1),
    /** Only on a `provided` trip: nothing is charged for a cancelled ride. */
    fareCents: nonNegativeCentsSchema.nullable(),
  });
export type RiderTrip = z.infer<typeof riderTripSchema>;

/** `GET /riders/me/trips`, newest first. The query is `tripListQuerySchema`. */
export const riderTripPageSchema = z.object({
  trips: z.array(riderTripSchema),
  /** Pass as `before` for the next page; `null` on the last. Never infer it from the row count. */
  nextBefore: z.string().uuid().nullable(),
});
export type RiderTripPage = z.infer<typeof riderTripPageSchema>;

/**
 * The carrier's filters. Both days are inclusive; either may be left out, and
 * no default applies here: the 30-day default is the web client's. There is no
 * carrier id: the carrier comes from the token, and zod strips an unknown key.
 */
export const carrierTripFilterSchema = z.object({
  driverId: z.string().uuid().optional(),
  from: tripDaySchema.optional(),
  to: tripDaySchema.optional(),
});
export type CarrierTripFilter = z.infer<typeof carrierTripFilterSchema>;

const rangeInOrder = (q: CarrierTripFilter): boolean =>
  q.from === undefined || q.to === undefined || q.from <= q.to;
const RANGE_ERROR = { message: 'from_after_to', path: ['to'] };

/** `GET /carrier/trips`, and `GET /admin/trips` too (#20). */
export const carrierTripListQuerySchema = carrierTripFilterSchema
  .extend({ before: z.string().uuid().optional() })
  .refine(rangeInOrder, RANGE_ERROR);
export type CarrierTripListQuery = z.infer<typeof carrierTripListQuerySchema>;

/**
 * `GET /carrier/trips/export`, and `GET /admin/trips/export` too (#20). `lang`
 * is the screen's, for the label columns.
 */
export const carrierTripExportQuerySchema = carrierTripFilterSchema
  .extend({ lang: z.enum(LANGUAGES).default('lv') })
  .refine(rangeInOrder, RANGE_ERROR);
export type CarrierTripExportQuery = z.infer<
  typeof carrierTripExportQuerySchema
>;
