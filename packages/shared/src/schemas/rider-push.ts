import { z } from 'zod';

/**
 * The `data` envelope of every push the api sends a RIDER: the arrival (#17)
 * and a driver's cancel (#326). One schema for both sides, for
 * `offer-push.ts`'s reasons: a renamed or missing kind fails typecheck on the
 * api, and the app routes a tap only on a kind listed here.
 *
 * Every value is a string, because Expo forwards `data` verbatim and does not
 * preserve types. The reason for a cancel is in the push's body, not here: the
 * app reads it back from the ride.
 */
export const riderPushDataSchema = z.object({
  kind: z.enum(['ride_arrived', 'ride_cancelled_by_driver']),
  rideId: z.string().min(1),
});

export type RiderPushData = z.infer<typeof riderPushDataSchema>;
