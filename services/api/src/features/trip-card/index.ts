/**
 * The trip card slice's public API (#326, K8): what a rider is told about
 * their ride. It reads only.
 *
 * - The carrier is the one frozen on the ride's accepted offer
 *   (`ride_offers.carrier_id`), never the driver's current link. The VID
 *   record keeps its own lookup.
 * - It has its own query rather than `RidesRepository.findWithQuote`, and
 *   imports neither `rides` nor `notifications`: `NotificationsModule` imports
 *   this one, and `RidesModule` imports `NotificationsModule`.
 *
 * The public tracking page holds the ride and not a rider's token, so it calls
 * `forRider(ride.riderId, ride.id)` and cuts the card down for a public link
 * (`TrackingService.view`). The receipt can call it the same way.
 */
export { TripCardModule } from './trip-card.module';
export { TripCardService } from './trip-card.service';
