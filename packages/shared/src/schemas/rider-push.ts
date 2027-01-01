import { z } from 'zod';

/**
 * The `data` envelope of every push the api sends a RIDER: the arrival (#17)
 * and a cancel whose reason the rider may read (#326). One schema for both sides, for
 * `offer-push.ts`'s reasons: a renamed or missing kind fails typecheck on the
 * api, and the app routes a tap only on a kind listed here.
 *
 * Every value is a string, because Expo forwards `data` verbatim and does not
 * preserve types. `orderId` (#22) is what the app hides a push by: the status
 * screen shows every car of an order, so a push about any of them repeats it.
 * A single ride is an order of one. The api always sends it; a push without
 * it still opens its ride and is hidden by `rideId`, as before #22. The reason
 * for a cancel is in the push's body, not here: the app reads it back from the
 * ride.
 */
export const riderPushDataSchema = z.object({
  kind: z.enum(['ride_arrived', 'ride_cancelled']),
  rideId: z.string().min(1),
  orderId: z.string().min(1).optional(),
});

export type RiderPushData = z.infer<typeof riderPushDataSchema>;
