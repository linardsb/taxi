import {
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  isInStatusSet,
  trackingTokenSchema,
  trackingUrl,
  trackingViewSchema,
  type ApiErrorBody,
  type LatLng,
  type MapsProvider,
  type TrackingView,
} from '@taxi/shared';
import { randomBytes } from 'node:crypto';
import { APP_ENV, type Env } from '../../../common/config/env.schema';
import { KV_STORE, type KeyValueStore } from '../../../common/kv/kv.store';
import { DRIVER_LOCATION_STORE, type DriverLocationStore } from '../../drivers';
import { MAPS_PROVIDER_ETA } from '../../geo';
import { PlatformConfigService } from '../../platform-config';
import { TripCardService } from '../../trip-card';
import {
  TRACKING_STATE_BY_STATUS,
  TRACKING_TERMINAL_GRACE_SECONDS,
  TRACKING_VIEW_MAX_PER_WINDOW,
  TRACKING_VIEW_WINDOW_SECONDS,
  estimateEtaMinutes,
  etaMinutesFromRoute,
  quantizeForEtaCache,
  trackingViewRateKey,
} from '../notifications.policy';
import { NotificationsRepository } from '../notifications.repository';
import { driverFirstName } from '../sms-templates';

/**
 * Minted at ride creation, one per ride, share-trip (#17) reuses it.
 * 12 random bytes → 16 base64url chars (12 is divisible by 3, so no padding)
 * — 96 bits, unguessable, and shape-pinned by `trackingTokenSchema`. Lives
 * HERE and not in @taxi/shared because shared is isomorphic and must not
 * touch `node:crypto`.
 *
 * WAS 16 BYTES / 22 CHARS until #136: the six characters bought back are
 * spent on the SMS segment budget, where a rider's `driver_assigned` message
 * has 70 UCS-2 characters and no slack. The 96 bits are the WHOLE defence
 * against guessing — `TRACKING_VIEW_MAX_PER_WINDOW` does not back them up.
 * `trackingViewRateKey` keys the window on the token itself, so it bounds
 * polling of a known token (the spend path, which is what
 * `notifications.policy.ts` says it is for) while every guess at an unknown
 * one gets a fresh window. Any further shortening has to be argued against
 * 2^96 alone.
 */
export function mintTrackingToken(): string {
  return randomBytes(12).toString('base64url');
}

/**
 * The `GET /track/:token` read model: everything the no-login page shows,
 * nothing else. Who drives, in which car, for which carrier and at what price
 * comes from the rider's own trip card (#326, K8); this service only decides how
 * much of it a public link may show. The rider's name and phone cannot leak:
 * `trackingViewSchema` has no field for them.
 */
@Injectable()
export class TrackingService {
  private readonly logger = new Logger(TrackingService.name);

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly tripCards: TripCardService,
    private readonly platformConfig: PlatformConfigService,
    @Inject(DRIVER_LOCATION_STORE)
    private readonly locations: DriverLocationStore,
    @Inject(MAPS_PROVIDER_ETA) private readonly maps: MapsProvider,
    @Inject(KV_STORE) private readonly kv: KeyValueStore,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /**
   * The link a rider shares for one of their cars (#17's share-trip): the same
   * page the SMS links to, with its scheme. Built here, from
   * `PUBLIC_TRACKING_BASE_URL` and the rider's stored language (Linards, 2 Jan
   * 2027), so the app never holds the base URL. An app rider's stored language
   * is LV until the app sends its own. One users read per call, so a
   * multi-car read pays it once for all its cars; a token of null (a legacy
   * ride) has no page and gives null.
   *
   * Best-effort, like the room join on the same read: a failed users read
   * costs the link (null), never the rider's read, which is what puts their
   * socket in the ride room.
   */
  async shareUrlFor(
    riderId: string,
  ): Promise<(token: string | null) => string | null> {
    let contact: Awaited<ReturnType<NotificationsRepository['riderContact']>>;
    try {
      contact = await this.repository.riderContact(riderId);
    } catch (error) {
      this.logger.warn({
        event: 'ride.notifications.share_url_failed',
        riderId,
        reason: error instanceof Error ? error.name : 'unknown',
        at: new Date().toISOString(),
      });
      return () => null;
    }
    const language = contact?.language ?? 'lv';
    const base = this.env.PUBLIC_TRACKING_BASE_URL;
    return (token) =>
      token === null ? null : trackingUrl(base, token, language);
  }

  async view(token: string): Promise<TrackingView> {
    // A malformed token is indistinguishable from an unknown one on purpose —
    // the page shows "not found" either way, and the shape check keeps
    // arbitrary strings out of the SQL below.
    if (!trackingTokenSchema.safeParse(token).success) {
      this.denied(token, 'unknown');
      throw new NotFoundException('tracking_token_unknown');
    }

    // Between the shape check and the read, deliberately. Shape-first means
    // arbitrary junk cannot mint unbounded Redis keys; before-the-read means a
    // throttled request costs no database round trip and no paid route call.
    await this.assertWithinRateLimit(token);

    const ride = await this.repository.rideByToken(token);
    if (!ride) {
      this.denied(token, 'unknown');
      throw new NotFoundException('tracking_token_unknown');
    }

    // PAGE-terminal, not machine-terminal: `completed` still has `→ settled`
    // ahead of it, but the page is done either way — gating on isTerminal()
    // kept a completed-but-never-settled ride's link alive forever.
    const state = TRACKING_STATE_BY_STATUS[ride.status];
    if (
      (state === 'completed' || state === 'cancelled') &&
      Date.now() - ride.updatedAt.getTime() >
        TRACKING_TERMINAL_GRACE_SECONDS * 1000
    ) {
      this.denied(token, 'expired');
      throw new GoneException('tracking_link_expired');
    }

    const { assigned, rates, complaintsEmail, ...trip } =
      await this.tripCards.forRider(ride.riderId, ride.id);

    let position: { lat: number; lng: number; at: string } | null = null;
    let etaMinutes: number | null = null;

    // Position and ETA only while a driver is actively committed — a completed
    // ride's page is a receipt, not a surveillance feed. The driver is the
    // CARD's, not the ride row's: they are two reads, and a swap between them
    // would put one driver's name beside another's position.
    if (assigned && isInStatusSet(ACTIVE_DRIVER_RIDE_STATUSES, ride.status)) {
      const recorded = await this.locations.positionOf(
        this.env.DEFAULT_CITY_ID,
        assigned.driverId,
      );
      if (recorded) {
        position = {
          lat: recorded.location.lat,
          lng: recorded.location.lng,
          at: new Date(recorded.atMs).toISOString(),
        };
        // To the pickup until the ride starts, to the destination after —
        // the passenger is IN the car by then, watching the remaining leg.
        const target =
          ride.status === 'in_progress'
            ? ride.request.destination.location
            : ride.request.pickup.location;
        etaMinutes = await this.roadEta(
          ride.id,
          assigned.driverId,
          recorded.location,
          target,
        );
      }
    }

    // A rider who booked by phone has only this page, so it shows them the
    // addresses, the price and the driver's surname (Linards, 2026-12-28).
    // Everyone else has those in the app, and a shared link leaves them out.
    const bookedByPhone = ride.bookingChannel === 'phone';

    const config = await this.platformConfig.forCity(this.env.DEFAULT_CITY_ID);

    // Parsed through the wire schema so neither a `Date` nor the driver's id
    // can leak onto the wire — the same discipline as RT_EVENT_SCHEMAS.
    return trackingViewSchema.parse({
      state,
      card: {
        trip: bookedByPhone ? trip : null,
        rates,
        complaintsEmail,
        assigned: assigned && {
          ...assigned,
          driverName:
            bookedByPhone || assigned.driverName === null
              ? assigned.driverName
              : driverFirstName(assigned.driverName),
        },
      },
      position,
      etaMinutes,
      dispatchPhone: config.dispatchPhone,
      updatedAt: ride.updatedAt.toISOString(),
    });
  }

  /**
   * Road ETA through the maps seam. The ORIGIN is quantized to the ~100 m grid
   * (policy) so the page's 5 s poll lands on the route cache: a paid call
   * happens when the driver crosses a cell, not once per poll.
   *
   * Quantization alone never bounded hostile polling, and #94 split that job
   * three ways: the SEAM owns the timeout and the negative cache (which is on
   * for this `eta` caller and deliberately off for pricing), and the PAGE owns
   * the token-scoped throttle in `view()`. IN-FLIGHT COALESCING REMAINS OPEN —
   * requests arriving before the first `setWithTtl` lands all miss and all
   * reach the source. The throttle BOUNDS that path; nothing here closes it.
   * #134 made the source self-hosted OSRM, so what is left is load on our own
   * box, not spend — still open.
   *
   * The displayed position stays raw; only the route origin is snapped.
   *
   * A maps outage degrades to the straight-line estimate rather than costing
   * the rider their page — an ETA that is 30% off beats a 500 at the kerb.
   *
   * The provider's error DETAIL deliberately does not appear here.
   * `geo.maps.route_failed` owns it, keyed by `cell` and correlated by time,
   * because a provider message could echo coordinates into a line
   * `logging-standard.md:14` forbids — and no key-set assertion can catch a
   * coordinate hiding inside a free-text field.
   */
  private async roadEta(
    rideId: string,
    driverId: string,
    from: LatLng,
    target: LatLng,
  ): Promise<number> {
    try {
      const route = await this.maps.route(quantizeForEtaCache(from), target);
      return etaMinutesFromRoute(route);
    } catch {
      // No coordinates in the payload, and no FREE TEXT either: the logging
      // standard forbids anything finer than a geozone name, this page is the
      // no-login one, and a provider message is the one field a coordinate
      // could ride in on unnoticed.
      this.logger.warn({
        event: 'ride.notifications.track_eta_failed',
        rideId,
        driverId,
        at: new Date().toISOString(),
      });
      // Raw, not quantized: there is no cache in this path, so the accuracy
      // costs nothing.
      return estimateEtaMinutes(from, target);
    }
  }

  /**
   * Spent before the database read, so a throttled request costs neither a
   * query nor a paid Routes call. INCR-then-check like the rides slice: a
   * GET-then-INCR would let a burst all read the same count and every one of
   * them through.
   */
  private async assertWithinRateLimit(token: string): Promise<void> {
    const key = trackingViewRateKey(token);
    const attempts = await this.kv.incrWithTtl(
      key,
      TRACKING_VIEW_WINDOW_SECONDS,
    );
    if (attempts <= TRACKING_VIEW_MAX_PER_WINDOW) return;

    // The key can expire between the INCR and this read, and a
    // retryAfterSeconds of 0 would read as "retry now" on a rejection.
    const retryAfterSeconds = Math.max(1, await this.kv.ttl(key));
    this.logger.warn({
      event: 'ride.notifications.track_view_throttled',
      tokenPrefix: token.slice(0, 4),
      attempts,
      at: new Date().toISOString(),
    });
    throw new HttpException(
      {
        message: 'too_many_requests',
        retryAfterSeconds,
      } satisfies ApiErrorBody,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private denied(token: string, reason: 'unknown' | 'expired'): void {
    // First 4 chars only: enough to correlate with a complaint, useless to
    // open the page.
    this.logger.warn({
      event: 'ride.notifications.track_view_denied',
      tokenPrefix: token.slice(0, 4),
      reason,
      at: new Date().toISOString(),
    });
  }
}
