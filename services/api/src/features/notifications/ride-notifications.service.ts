import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  formatMessage,
  RT,
  type CancelReasonCode,
  type Language,
  type Ride,
  type RiderPushData,
  type RideStatus,
  SMS_ETA_MAX_DISPLAY_MINUTES,
  SMS_ORDER_LINKS_MAX_SEGMENTS,
  type SmsKind,
  type PushMessage,
  type PushProvider,
  type SmsProvider,
  smsSegments,
  trackingLink,
} from '@taxi/shared';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { maskPhone, SMS_PROVIDER } from '../auth';
import { DRIVER_LOCATION_STORE, type DriverLocationStore } from '../drivers';
import { PUSH_PROVIDER } from '../push';
import { RealtimeService } from '../realtime';
import type { TransitionedRide } from '../rides';
import { bookingConfirmation } from './booking-confirmation';
import { missingCarsSms } from './missing-cars';
import { estimateEtaMinutes } from './notifications.policy';
import {
  NotificationsRepository,
  type NotifiableRide,
} from './notifications.repository';
import { NO_DRIVER_CODES, riderCancelPush } from './rider-cancel-push';
import { smsDriverName } from './sms-templates';

/** The `kind` a rider push is logged under; `RiderPushData.kind` is the wire's. */
type RiderPushKind = 'driver_arrived' | 'ride_cancelled';

/**
 * The rider's SMS and push story (#63, #17), hanging off two post-commit hooks:
 * `RidesService.createRide` (booking confirmed) and
 * `RideTransitionService.emitStatus` (driver assigned / arrived / cancelled).
 *
 * Send policy (rider-ux-evidence.md §3.3, amended by #135): the confirmation
 * goes to every channel and carries the tracking link; the driver-details AND
 * arrival messages go only to PHONE bookings (#63) — an app rider sees both
 * moments on the ride-status screen WHILE IT IS IN FRONT. A push tells them the
 * car arrived (#17), or that the ride was cancelled and why, when the rider may
 * read the reason (#326); the app hides it only on that ride's own status
 * screen. A phone booking gets a message for one cancel only: a car of a
 * multi-car order that ended with no driver (#22). Budget: 1 SMS/ride app
 * channel, 3 phone channel. An order has one confirmation for all its cars, so
 * N cars cost 1 SMS app channel and 1 + 2N phone channel (`derived`: the
 * confirmation, plus each car's assigned and arrival texts; a car that ends
 * with no driver costs its one missing-car text). A pickup PIN (#258) goes in
 * the arrival text, still one segment (`sms-budget.test.ts`).
 *
 * NEVER THROWS, structurally: both entry points wrap their whole body — an
 * SMS failure never fails a booking. The `sms_send_failed` ERROR log is the
 * durable alarm; `dispatch:sms_failed` (#18) mirrors it onto Dina's console
 * so she can phone the rider the moment the platform fails them.
 *
 * Every body leaves through `sendSms`, which counts its billed segments. The
 * two ONE-LINK templates are budgeted to fit ONE UCS-2 segment at the maximum
 * of every bound (#136) — the derivation lives in `@taxi/shared`'s
 * `tracking-link.ts`, the proof in `packages/shared/tests/sms-budget.test.ts`.
 */
@Injectable()
export class RideNotificationsService {
  private readonly logger = new Logger(RideNotificationsService.name);

  constructor(
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    private readonly repository: NotificationsRepository,
    @Inject(DRIVER_LOCATION_STORE)
    private readonly locations: DriverLocationStore,
    private readonly realtime: RealtimeService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /**
   * Post-commit hook #1: the ride rows are committed, `trackingToken` is set.
   * Called once per booking with every car of it, in the order that numbers
   * them (#22): one text for them all, logged under the first car.
   */
  async onRideCreated(cars: readonly Ride[]): Promise<void> {
    const [ride] = cars;
    if (!ride) return; // a booking has at least one ride
    try {
      const rider = await this.repository.riderContact(ride.riderId);
      if (!rider) return; // FK makes this unreachable; a missing row must not throw here

      await this.sendSms(
        ride.id,
        'booking_confirmed',
        ride.bookingChannel,
        rider.phone,
        bookingConfirmation(
          rider.language,
          cars,
          this.env.PUBLIC_TRACKING_BASE_URL,
        ),
        cars.length > 1 ? SMS_ORDER_LINKS_MAX_SEGMENTS : 1,
      );
    } catch (error) {
      this.logSendFailed(ride.id, 'booking_confirmed', error);
    }
  }

  /**
   * Post-commit hook #2, fired by `emitStatus` on EVERY transition and
   * filtered here to the two that carry an SMS, plus a cancel whose reason the
   * rider may read: `cancelReasonCode` is non-null for exactly those (#326).
   *
   * `accepted` is reachable MORE THAN ONCE per ride since #19 added the
   * dispatcher release (`accepted|arriving → requested`): a reassign walks the
   * ride back into the cascade and a second driver accepts it. That repeat is
   * intended — each `driver_assigned` names the ride's CURRENT driver, plate
   * and ETA, so the second message is a correction rather than a duplicate,
   * and it is the only way the rider learns their car changed.
   *
   * Still no dedupe table, but NOT because the statuses fire once: `emitStatus`
   * runs once per APPLIED transition, race-guarded by the conditional UPDATE,
   * so a duplicate SMS would mean a duplicate assignment. See the plan's NOTES
   * on the rejected outbox.
   */
  async onStatus(
    ride: TransitionedRide,
    from: RideStatus,
    cancelReasonCode: CancelReasonCode | null = null,
  ): Promise<void> {
    if (cancelReasonCode !== null) {
      await this.onCancelledWithReason(ride, cancelReasonCode);
      return;
    }
    if (ride.status !== 'accepted' && ride.status !== 'arrived') return;
    const kind: SmsKind =
      ride.status === 'accepted' ? 'driver_assigned' : 'driver_arrived';

    try {
      const details = await this.repository.rideById(ride.id);
      if (!details || !details.driverId) return;
      // An app rider sees both moments on `/book/status` while the app is
      // OPEN — `accepted` reads «Auto ir atrasts», `arrived` «Auto ir klāt»
      // (`status-screen.tsx` statusKey) — so neither SMS is theirs (#135,
      // SMS volume lever 1). Phone bookings (#63) keep everything — SMS is
      // their only channel.
      //
      // BACKGROUNDED is what #17's push closes. The screen is a foreground
      // signal, so before this branch an app rider at the kerb with the phone
      // in their pocket was told nothing at all — the regression #135's AC #5
      // priced and deliberately shipped behind a human decision. The arrival
      // push is the SMS's replacement, not an addition: one message either
      // way, and the app channel still costs no SMS segment.
      //
      // `driver_assigned` stays silent for app riders. It is not a duplicate
      // of nothing — the rider is still IN the app, having just booked — and
      // a push per status hop is how an alarm budget gets spent on noise.
      //
      // `=== 'app'` rather than `!== 'phone'`: a channel we cannot vouch for
      // gets the SMS (fail open), which is also the AC's "channel unknown →
      // send". Note this slice is NOT uniform on that question —
      // `bookingConfirmation` fails the opposite way, withholding the
      // tracking link from any channel that is not `phone`. Whoever adds a
      // third channel has to settle both, and a `web` rider would otherwise
      // be denied the link at booking and handed it at assignment.
      if (details.bookingChannel === 'app') {
        if (kind === 'driver_arrived') await this.pushArrival(details);
        return;
      }

      const rider = await this.repository.riderContact(ride.riderId);
      if (!rider) return;
      const card = await this.repository.driverCard(
        details.driverId,
        details.vehicleId,
      );
      const plate = card.plate ?? '—';

      const body =
        kind === 'driver_assigned'
          ? formatMessage(rider.language, 'sms.driver_assigned', {
              driver: smsDriverName(card.name),
              plate,
              eta: await this.etaToPickup(details),
              // A legacy row can lack a token, but every phone booking
              // postdates the column — the empty-link branch is theoretical.
              link: details.trackingToken
                ? trackingLink(
                    this.env.PUBLIC_TRACKING_BASE_URL,
                    details.trackingToken,
                    rider.language,
                  )
                : '',
            })
          : await this.arrivalBody(ride.id, rider.language, plate);

      await this.sendSms(
        ride.id,
        kind,
        details.bookingChannel,
        rider.phone,
        body,
      );
    } catch (error) {
      this.logSendFailed(ride.id, kind, error, from);
    }
  }

  /** The phone rider's arrival text, with their pickup PIN when they have one (#258). */
  private async arrivalBody(
    rideId: string,
    language: Language,
    plate: string,
  ): Promise<string> {
    const pin = await this.repository.pickupPin(rideId);
    return pin === null
      ? formatMessage(language, 'sms.driver_arrived', { plate })
      : formatMessage(language, 'sms.driver_arrived_pin', { plate, pin });
  }

  /**
   * A cancel whose reason the rider may read (#326): the driver's, or no
   * driver found. The app rider is told, with the reason in their language.
   * No driver for a car of a multi-car order says how many cars are missing
   * instead (#22, Linards's Q1), and that is the one cancel a phone rider is
   * told about, by text. `missingCarsNotice` picks the wording for both.
   * Its own `try`, because a failure here is a lost push: in `onStatus`'s it
   * would raise the dispatcher's SMS alarm.
   */
  private async onCancelledWithReason(
    ride: TransitionedRide,
    code: CancelReasonCode,
  ): Promise<void> {
    try {
      const details = await this.repository.rideById(ride.id);
      if (!details) return;
      // Linards's Q1 (#22) is about a car no driver was found for; a driver's
      // cancel keeps the single-ride push, as Q2 says.
      const carMissing =
        NO_DRIVER_CODES.includes(code) && details.request.vehicleCount > 1;
      if (details.bookingChannel !== 'app') {
        if (carMissing) await this.smsCarMissing(details);
        return;
      }
      const legStatuses = carMissing
        ? await this.repository.orderLegStatuses(ride.orderId)
        : null;
      await this.pushToRider(details, 'ride_cancelled', (language) =>
        riderCancelPush(language, ride, code, legStatuses),
      );
    } catch (error) {
      this.logPushFailed(
        ride.id,
        'ride_cancelled',
        error instanceof Error ? error.message : 'unknown',
      );
    }
  }

  /**
   * The phone rider's missing-car text (#22). Its own `try`, reads included: a
   * failure here is a lost text, which the dispatcher's SMS alarm is for.
   */
  private async smsCarMissing(details: NotifiableRide): Promise<void> {
    try {
      const rider = await this.repository.riderContact(details.riderId);
      if (!rider) return;
      const legs = await this.repository.orderLegStatuses(details.orderId);
      await this.sendSms(
        details.id,
        'car_missing',
        details.bookingChannel,
        rider.phone,
        missingCarsSms(rider.language, legs),
      );
    } catch (error) {
      this.logSendFailed(details.id, 'car_missing', error);
    }
  }

  /**
   * The app rider's arrival push (#17) — the replacement for the SMS #135
   * stopped, and the ONLY arrival signal that reaches a backgrounded rider.
   */
  private async pushArrival(details: NotifiableRide): Promise<void> {
    await this.pushToRider(details, 'driver_arrived', async (language) => {
      // The plate, read the same way the SMS read it — off the vehicle
      // stamped on the ride at assignment (#86), never the driver's current
      // fleet. `driverId` is non-null here: `onStatus` returned above if not.
      const card = await this.repository.driverCard(
        details.driverId!,
        details.vehicleId,
      );
      return {
        title: formatMessage(language, 'push.rider_arrived_title'),
        body: formatMessage(language, 'push.rider_arrived_body', {
          plate: card.plate ?? '—',
        }),
        data: {
          kind: 'ride_arrived',
          rideId: details.id,
          orderId: details.orderId,
        } satisfies RiderPushData,
      };
    });
  }

  /**
   * The single exit for every rider push. `message` is built only once there
   * is a token to send it to.
   *
   * NEVER THROWS, like every other path in this class: a push is best-effort
   * and must not cost the rider anything else if Expo is down. A failure here
   * is a log line and nothing more — there is no SMS fallback, deliberately:
   * falling back would re-spend the segment #135 saved on every Expo hiccup,
   * and the rider still has the screen when they open the app.
   *
   * `no_token` is the ORDINARY case, not an alarm — a rider who declined the
   * permission, or whose app predates registration, simply has none.
   */
  private async pushToRider(
    ride: Pick<NotifiableRide, 'id' | 'riderId'>,
    kind: RiderPushKind,
    message: (language: Language) => PushMessage | Promise<PushMessage>,
  ): Promise<void> {
    const at = new Date().toISOString();
    try {
      const target = await this.repository.riderPushTarget(ride.riderId);
      if (!target?.pushToken) {
        this.logger.log({
          event: 'ride.notifications.push_skipped',
          rideId: ride.id,
          kind,
          reason: 'no_token',
          at,
        });
        return;
      }
      const result = await this.push.send(
        target.pushToken,
        await message(target.language),
      );
      if (result.ok) {
        this.logger.log({
          event: 'ride.notifications.push_sent',
          rideId: ride.id,
          kind,
          language: target.language,
          at,
        });
        return;
      }
      if (result.reason === 'device_not_registered') {
        await this.repository.setRiderPushToken(ride.riderId, null);
      }
      this.logPushFailed(ride.id, kind, result.reason);
    } catch (error) {
      this.logPushFailed(
        ride.id,
        kind,
        error instanceof Error ? error.message : 'unknown',
      );
    }
  }

  private logPushFailed(
    rideId: string,
    kind: RiderPushKind,
    reason: string,
  ): void {
    this.logger.warn({
      event: 'ride.notifications.push_failed',
      rideId,
      kind,
      reason,
      at: new Date().toISOString(),
    });
  }

  /** `?` over a fabricated number when the driver has no recorded position. */
  private async etaToPickup(details: NotifiableRide): Promise<number | '?'> {
    if (!details.driverId) return '?';
    const position = await this.locations.positionOf(
      this.env.DEFAULT_CITY_ID,
      details.driverId,
    );
    if (!position) return '?';
    // DISPLAY-only clamp, one of #136's four bounds. The value is already an
    // estimate, and a >99-minute pickup ETA means dispatch assigned a driver
    // ~41 km away — a bug the rider's SMS should not spend a second billed
    // segment reporting to three digits.
    return Math.min(
      SMS_ETA_MAX_DISPLAY_MINUTES,
      estimateEtaMinutes(position.location, details.request.pickup.location),
    );
  }

  /**
   * The single exit for every rider SMS: count, assert, send, log.
   *
   * The `sms_multi_segment` warn is an ASSERTION, not a budget backstop. With
   * `smsDriverName`, the ETA clamp, `vehicleSchema.plate`'s `.max(10)` and the
   * `PUBLIC_TRACKING_BASE_URL` host gate at boot, no input can push a one-link
   * template past one segment, nor an order's confirmation past `maxSegments` —
   * so this firing in production means the derivation in `tracking-link.ts` is
   * wrong, which is what makes it worth an alarm. It never gates the send: the
   * rider gets their message either way.
   *
   * THAT GUARANTEE IS PRODUCTION-ONLY (PR #245 F5). Three of the four bounds
   * hold everywhere, but the host gate is enforced only under
   * `NODE_ENV === 'production'`; dev and CI default to `http://localhost:3000`,
   * a 14-character host — four OVER the ceiling the derivation solves for. At
   * that host a driver called *Aleksandrs* (10) in plate `LV-12345` (8) at a
   * 5-minute ETA renders RU `driver_assigned` at 71 characters / 2 segments
   * (`observed`), so LOCALLY this warn says nothing about the derivation.
   * `ride-notifications.service.spec.ts` pins the production case by
   * overriding the host to the enforced ceiling.
   */
  private async sendSms(
    rideId: string,
    kind: SmsKind,
    channel: string,
    phone: string,
    body: string,
    maxSegments = 1,
  ): Promise<void> {
    const segments = smsSegments(body);
    if (segments > maxSegments) {
      // NEVER the body: it carries the rider's tracking link and the driver's
      // name (logging-standard.md).
      this.logger.warn({
        event: 'ride.notifications.sms_multi_segment',
        rideId,
        kind,
        segments,
        at: new Date().toISOString(),
      });
    }

    await this.sms.send(phone, body);
    this.logSent(rideId, kind, channel, phone);
  }

  private logSent(
    rideId: string,
    kind: SmsKind,
    channel: string,
    phone: string,
  ): void {
    // The metrics ledger's "SMS spend €/week" is derived from THIS event
    // (kind + channel) — rename nothing without updating docs/ux-metrics-ledger.md.
    this.logger.log({
      event: 'ride.notifications.sms_sent',
      rideId,
      kind,
      channel,
      phone: maskPhone(phone),
      at: new Date().toISOString(),
    });
  }

  private logSendFailed(
    rideId: string,
    kind: SmsKind,
    error: unknown,
    from?: RideStatus,
  ): void {
    // ERROR on purpose: this IS the alarm for a rider left without their SMS.
    this.logger.error({
      event: 'ride.notifications.sms_send_failed',
      rideId,
      kind,
      ...(from !== undefined && { previousStatus: from }),
      reason: error instanceof Error ? error.message : 'unknown',
      at: new Date().toISOString(),
    });

    // Mirror the alarm onto the console (#18). Its own try/catch, same as
    // raiseUnclaimed's: a schema drift or gateway hiccup here must not turn a
    // failed SMS into a thrown notification hook.
    try {
      this.realtime.emitToDispatch(
        this.env.DEFAULT_CITY_ID,
        RT.dispatchSmsFailed,
        { rideId, kind, at: new Date().toISOString() },
      );
    } catch (emitError) {
      this.logger.warn({
        event: 'ride.notifications.sms_alert_emit_failed',
        rideId,
        kind,
        reason: emitError instanceof Error ? emitError.message : 'unknown',
        at: new Date().toISOString(),
      });
    }
  }
}
