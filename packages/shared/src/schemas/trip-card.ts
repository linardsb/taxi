import { z } from 'zod';
import { nonNegativeCentsSchema } from '../money';
import { platformConfigSchema } from './platform-config';
import { rideTariffSchema } from './tariff';

/**
 * What a rider is told about their ride (#326, K8): `GET /rides/:rideId/trip-card`.
 * One read for the rider app and the public tracking page now, and for the
 * receipt later.
 *
 * `assigned.driverId` is there so the rider app can compare it with the ride
 * read's and hide a driver who has been swapped out; a rider already gets it on
 * that read. The tracking page's answer leaves it out, and more on some rides:
 * `trackingViewSchema` says what.
 */
export const tripCardSchema = z.object({
  pickup: z.string(),
  destination: z.string(),
  totalCents: nonNegativeCentsSchema,
  /** Today's tariff row, not a copy taken at booking. */
  rates: rideTariffSchema.pick({
    baseCents: true,
    perKmCents: true,
    perMinuteCents: true,
    minimumFareCents: true,
  }),
  complaintsEmail: platformConfigSchema.shape.complaintsEmail,
  /** Null outside `DRIVER_IDENTITY_VISIBLE_STATUSES`. A null field is data nobody recorded. */
  assigned: z
    .object({
      driverId: z.string().uuid(),
      carrierName: z.string().nullable(),
      carrierRegisterNumber: z.string().nullable(),
      driverName: z.string().nullable(),
      driverPhotoUrl: z.string().nullable(),
      driverRegisterNumber: z.string().nullable(),
      plate: z.string().nullable(),
    })
    .nullable(),
});
export type TripCard = z.infer<typeof tripCardSchema>;
