/**
 * The notifications slice's public API — nothing outside imports past this
 * file.
 *
 * WHO MAY CROSS, AND WHY (the rides-barrel convention):
 *
 * - `RideNotificationsService` — injected by the rides slice ONLY, at its two
 *   post-commit hook points (`RidesService.createRide`,
 *   `RideTransitionService.emitStatus`). The dependency runs
 *   `RidesModule → NotificationsModule`, one way: this slice reads ride rows
 *   through its own repository and must never import the rides slice at
 *   runtime (the `TransitionedRide` import is type-only).
 * - `mintTrackingToken` — called by the rides slice at creation, so every
 *   ride is born trackable (#17's share-trip reuses the token). It lives here
 *   rather than in @taxi/shared because shared is isomorphic and must not
 *   touch `node:crypto`; it is a pure function rather than a service method
 *   so minting a token cannot require this module's providers.
 * - `TrackingService` — injected by the rides slice for `shareUrlFor` only
 *   (#17's share-trip link on the rider's ride read). The page's `view` stays
 *   this slice's own, behind `TrackingController`.
 *
 * KNOWN GAPS — seen and accepted for the pilot, not overlooked:
 *
 * - No real SMS provider: the stub logs instead of delivering, and production
 *   boot refuses it (auth's `smsProviderFactory`, reused here). A paid
 *   provider swaps inside that factory only.
 * - A phone caller is texted only for a driver's cancel (#326) and a missing
 *   car of an order (#22); other cancels send no SMS.
 *
 * (#18 closed the old "`sms_send_failed` is an ERROR log and nothing more"
 * gap: the same failure now also emits `dispatch:sms_failed` to the console.)
 */
export { NotificationsModule } from './notifications.module';
export { RideNotificationsService } from './ride-notifications.service';
export {
  mintTrackingToken,
  TrackingService,
} from './tracking/tracking.service';
