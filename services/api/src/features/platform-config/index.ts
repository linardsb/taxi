/**
 * The platform-config slice's public API — nothing outside imports past this
 * file. The repository is deliberately absent: the service is the boundary.
 *
 * Owns the per-city knobs the platform runs on: every read of the row, and the
 * admin's `GET`/`PUT /admin/platform-config` (#20). Pricing consumes
 * `commissionPct`; dispatch consumes `offerTimeoutSeconds`,
 * `defaultDispatchMode`, `unclaimedAlertSeconds` and `noDriverFoundSeconds`.
 *
 * KNOWN GAP — seen and accepted for the pilot, not overlooked:
 *
 * - No cache. Every call is a query; see the service docblock for why that is
 *   deliberate rather than pending.
 */
export { PlatformConfigModule } from './platform-config.module';
export { PlatformConfigService } from './platform-config.service';
