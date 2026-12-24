import { formatEur, type LatLng, type RideOffer } from '@taxi/shared';
import { paymentMethodLabel, pctLabel } from '@/features/active-ride';
import type { T } from '@/features/i18n';
import type { LatestFix } from '@/features/location';
import type { OfferState } from './offer-state';

/**
 * Above this the card collapses to fare · you-keep · payment · accept/decline
 * (`docs/research/driver-ux-evidence.md` §5.2: "above ~10 km/h").
 * `derived`: 10 km/h ÷ 3.6 = 2.78 m/s.
 */
export const GLANCE_SPEED_MPS = 10 / 3.6;

export interface OfferCardProps {
  fare: string;
  youKeep: string;
  pickup: string;
  destination: string;
  eta: string;
  /** Trip duration · km · €/km (#260); null when there is nothing true to show. */
  trip: string | null;
  /** Straight-line km from the phone's newest fix; null without one. */
  km: number | null;
  payment: string;
  countdown: string;
  glance: boolean;
  queue: string | null;
  a11yLabel: string;
  accepting: boolean;
  /** The server is not answering: decline is disabled and the card says why. */
  unreachable: boolean;
}

const EARTH_RADIUS_KM = 6_371;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance; the card's "pickup km" is straight-line by design (no routed leg). */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export function youKeepLabel(offer: RideOffer, t: T): string {
  return t('driver.offer.you_keep', {
    amount: formatEur(offer.split.driverNetCents),
    // From the persisted split, never a literal: a 0% override reads 100.
    pct: pctLabel(100 - offer.split.commissionPct),
  });
}

/**
 * «Brauciens ~18 min · 11.7 km · €0.90/km» (#260), or null when there is
 * nothing true to show: no stored trip, or one under 50 m — it would print
 * "0.0 km" beside a rate divided by the real metres (40 m → €263.50/km).
 * €/km is the driver's NET per routed trip km — user decision 2026-09-26;
 * the pickup leg is excluded because its km is straight-line and absent
 * without a fix. Integer cents, rounded once, before `formatEur` truncates.
 */
export function tripLabel(offer: RideOffer, t: T): string | null {
  const trip = offer.trip;
  if (!trip || trip.distanceMeters < 50) return null;
  return t('driver.offer.trip', {
    minutes: Math.ceil(trip.durationSeconds / 60),
    km: (trip.distanceMeters / 1000).toFixed(1),
    rate: formatEur(
      Math.round((offer.split.driverNetCents * 1000) / trip.distanceMeters),
    ),
  });
}

/** The pure state → view mapper; `null` when there is no card to draw. */
export function offerCardProps(
  state: OfferState,
  latest: LatestFix | null,
  t: T,
): OfferCardProps | null {
  const pending = state.pending;
  if (!pending) return null;
  const { offer } = pending;
  const kmRaw = latest
    ? haversineKm({ lat: latest.lat, lng: latest.lng }, offer.pickup.location)
    : null;
  const km = kmRaw === null ? null : Math.round(kmRaw * 10) / 10;
  const seconds = Math.ceil(state.remainingMs / 1000);
  const fare = formatEur(offer.quote.totalCents);
  const net = formatEur(offer.split.driverNetCents);
  const pickup = t('driver.offer.pickup', { address: offer.pickup.address });
  const destination = t('driver.offer.destination', {
    address: offer.destination.address,
  });
  const eta = t('driver.offer.eta', {
    minutes: Math.ceil(offer.etaSeconds / 60),
    km: km === null ? '—' : km.toFixed(1),
  });
  const trip = tripLabel(offer, t);
  const payment = paymentMethodLabel(t);
  const queue = queueLabel(state.queue, t);
  return {
    fare: t('driver.offer.fare', { amount: fare }),
    youKeep: youKeepLabel(offer, t),
    pickup,
    destination,
    eta,
    trip,
    km,
    payment,
    countdown: t('driver.offer.countdown', { seconds }),
    glance: state.speedMps !== null && state.speedMps > GLANCE_SPEED_MPS,
    queue,
    // The card is ONE accessible node: `Pressable` defaults `accessible` to
    // true, which collapses the subtree, and an explicit label then REPLACES
    // the child text instead of adding to it. So this composes every line the
    // sighted driver reads rather than restating three of them — the payment
    // method above all, which is the field `ride:offer` carries it for. The
    // accept instruction is appended LAST so nobody is told to tap before
    // hearing how the fare is paid. Glance mode hides the addresses
    // visually only; audio keeps them, because speed is not blindness.
    //
    // No `seconds` in here (#263): a name that changes every tick fires a
    // content-changed event every tick, and TalkBack re-reads all seven
    // segments on each one — which saturated the speech queue and starved the
    // per-tick countdown announcements `OfferCard` made then. Time left reaches
    // the audio channel through one announcement at arrival (#279).
    a11yLabel: [
      t('driver.offer.a11y_card', { amount: fare, net }),
      payment,
      pickup,
      destination,
      trip,
      eta,
      queue,
      t('driver.offer.a11y_accept'),
    ]
      .filter((line): line is string => Boolean(line))
      // Only `a11y_card` and `a11y_accept` end in a full stop; the middle
      // segments are label forms («Skaidrā naudā», «Iekāpšana: {address}»), so
      // a bare space runs the payment method into the pickup address with no
      // pause — the one boundary the ordering above rests on. Terminated per
      // segment rather than `.join('. ')`, which double-punctuates after the
      // two that already carry it.
      .map((line) => (/[.!?]$/.test(line) ? line : `${line}.`))
      .join(' '),
    accepting: state.phase === 'accepting',
    unreachable: state.unreachable,
  };
}

/**
 * The live `driver:queue` only. The offer's own `queuePosition` carries no
 * zone size or slug, and the api broadcasts the zone's ranks BEFORE it emits
 * a queue-mode offer (enrolment runs inside `findCandidates`), so the event is
 * already here by the time the card is — the same string home shows.
 */
export function queueLabel(queue: OfferState['queue'], t: T): string | null {
  if (!queue) return null;
  return t('driver.queue.position', {
    position: queue.position,
    size: queue.size,
    zone: queue.geozoneSlug,
  });
}
