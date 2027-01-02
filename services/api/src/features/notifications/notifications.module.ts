import { Module } from '@nestjs/common';
import { APP_ENV } from '../../common/config/env.schema';
import { smsProviderFactory, SMS_PROVIDER } from '../auth';
import { DriversModule } from '../drivers';
import { GeoModule } from '../geo';
import { PlatformConfigModule } from '../platform-config';
import { PushModule } from '../push';
import { RealtimeModule } from '../realtime';
import { TripCardModule } from '../trip-card';
import { NotificationsRepository } from './notifications.repository';
import { RideNotificationsService } from './ride-notifications.service';
import { TrackingController } from './tracking/tracking.controller';
import { TrackingService } from './tracking/tracking.service';

/**
 * `SMS_PROVIDER` is bound HERE TOO, with auth's exported factory — a
 * deliberate duplicate: Nest providers are module-scoped, two provider
 * instances are harmless, and the test harness's `overrideProvider(SMS_PROVIDER)`
 * replaces the token in EVERY module that declares it, so one
 * `RecordingSmsProvider` still captures both OTP and ride SMS. Note the
 * precondition — `overrideProvider` merges into an existing declaration and
 * never creates one (`@nestjs/core`'s `Module.replace` is gated on
 * `hasProvider`), so it is THIS entry that puts the ride path under the
 * harness, not the override's reach. Delete it and the integration suites
 * stop compiling the graph rather than quietly using the real provider.
 * Importing AuthModule instead would work only if auth exported its provider
 * binding, which would let ANY module inject SMS off auth's back silently.
 *
 * `PlatformConfigModule` is deliberately not `@Global()` — the import is the
 * declared dependency (`dispatchPhone` on the tracking view). `DriversModule`
 * supplies `DRIVER_LOCATION_STORE` for live positions. `GeoModule` supplies
 * `MAPS_PROVIDER_ETA` — the tracking page's OWN cached facade, not pricing's
 * `MAPS_PROVIDER` (#94): the page reads `durationSeconds`, so it needs the
 * short TTL and the negative cache that the booking path must not have.
 * `RealtimeModule` supplies `RealtimeService` for the `dispatch:sms_failed`
 * console alert (#18) — mirroring how `DispatchModule` gets its emits.
 *
 * `PushModule` supplies `PUSH_PROVIDER` for #17's rider arrival push — the
 * same provider-only slice the drivers nudge uses, imported rather than
 * re-bound so one `PUSH_PROVIDER=expo` switch covers both senders.
 *
 * `TripCardModule` supplies the tracking view's driver, car, carrier, price and
 * rates (#326, K8). It must never import this module or `rides`: a cycle.
 *
 * No `imports` entry for `KV_STORE` (the view throttle): `KvModule` is
 * `@Global()`.
 */
@Module({
  imports: [
    DriversModule,
    GeoModule,
    PlatformConfigModule,
    PushModule,
    RealtimeModule,
    TripCardModule,
  ],
  controllers: [TrackingController],
  providers: [
    RideNotificationsService,
    NotificationsRepository,
    TrackingService,
    {
      provide: SMS_PROVIDER,
      inject: [APP_ENV],
      useFactory: smsProviderFactory,
    },
  ],
  // The rides slice fires both hooks, and builds the rider's share link (#17).
  exports: [RideNotificationsService, TrackingService],
})
export class NotificationsModule {}
