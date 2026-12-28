import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AppConfigModule } from './common/config/app-config.module';
import { DbModule } from './common/db/db.module';
import { KvModule } from './common/kv/kv.module';
import { MalformedRequestFilter } from './common/malformed-request.filter';
import { QueryFailedFilter } from './common/query-failed.filter';
import { AuthModule, JwtAuthGuard, RolesGuard } from './features/auth';
import { CarriersModule } from './features/carriers';
import { DispatchModule } from './features/dispatch';
import { CustomersModule } from './features/customers';
import { DriversModule } from './features/drivers';
import { GeozonesModule } from './features/geozones';
import { LedgerModule } from './features/ledger';
import { NotificationsModule } from './features/notifications';
import { PaymentsModule } from './features/payments';
import { PrivacyModule } from './features/privacy';
import { RealtimeModule } from './features/realtime';
import { RidersModule } from './features/riders';
import { RidesModule } from './features/rides';
import { TelephonyModule } from './features/telephony';
import { TripCardModule } from './features/trip-card';
import { TripsModule } from './features/trips';

@Module({
  imports: [
    AppConfigModule,
    DbModule,
    KvModule,
    AuthModule,
    // Order-independent: injects nothing but the global DRIZZLE; its interceptor
    // writes the staff access log for routes marked @StaffAccess (#320).
    PrivacyModule,
    RealtimeModule,
    // Order-independent: injects nothing but the global DRIZZLE. The drivers
    // slice imports only its pure `adminLicence` function (#319).
    CarriersModule,
    DriversModule,
    // Order-independent: the slice owns two write-only routes and injects
    // nothing but the global DRIZZLE. The arrival push that consumes the
    // token it stores lives in NotificationsModule, not here (#17).
    RidersModule,
    GeozonesModule,
    // Before RidesModule: the dispatcher booking path (in DispatchModule)
    // resolves a caller through this slice, then delegates to RidesService.
    CustomersModule,
    // Order-independent: nothing injects TELEPHONY_PROVIDER yet. Bound anyway
    // so the seam is live rather than a file (#19) — a gateway lands as a
    // one-line swap in TelephonyModule.
    TelephonyModule,
    // Before RidesModule: rides fires the SMS hooks this module owns (#63).
    NotificationsModule,
    // GeoModule, PlatformConfigModule and PricingModule arrive transitively.
    RidesModule,
    // After RidesModule: dispatch consumes the rides slice's repository and
    // transition writer.
    DispatchModule,
    LedgerModule,
    // Order-independent: read-only, injects nothing but the global DRIZZLE.
    TripsModule,
    // Order-independent too: it only reads.
    TripCardModule,
    // After RidesModule and LedgerModule: payments composes the rides slice's
    // transition writer and repository with the ledger's posting engine. The
    // dependency runs one way only — RidesModule must never import this.
    PaymentsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Order matters: global guards run in registration order, so authenticate
    // before authorizing — RolesGuard would otherwise read an undefined user.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Here and not in main.ts, which the test harness never runs.
    { provide: APP_FILTER, useClass: MalformedRequestFilter },
    // Catches a disjoint type, so the order of the two filters does not matter.
    { provide: APP_FILTER, useClass: QueryFailedFilter },
  ],
})
export class AppModule {}
