'use client';

import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  BOARD_LIVE_RIDE_STATUSES,
  formatMessage,
  isInStatusSet,
  orderProgressFor,
  type BoardRideStatus,
  type DispatchBoardEvent,
  type Language,
  type MessageKey,
  type RideStatus,
} from '@taxi/shared';
import { useEffect, useRef } from 'react';
import { RideRowActions } from '@/features/override';
import { CascadeStrip } from '@/features/zones';
import { ageOf } from './age';

const LANG: Language = 'lv';

type BoardRide = DispatchBoardEvent['rides'][number];
type BoardOrder = DispatchBoardEvent['orders'][number];

/** What every row needs besides its ride. */
type RowProps = Readonly<{
  serverNowMs: number;
  onAssign: (ride: BoardRide) => void;
  onCancel: (ride: BoardRide) => void;
  onShowPin: (ride: BoardRide) => void;
}>;
type SectionProps = RowProps & Readonly<{ flashRideIds: ReadonlySet<string> }>;

/**
 * TOTAL over `BoardRideStatus`, not `Partial<Record<RideStatus, …>>`. The api
 * decides what the board carries via `BOARD_LIVE_RIDE_STATUSES`; a `Partial`
 * let the console restate that set by hand, so adding a status there — the
 * scheduled-rides work is the named case — would return rides the query
 * serves, the wire schema accepts (`z.enum(RIDE_STATUSES)` is the full set),
 * and this file matches against no bucket: work silently missing from Dina's
 * board with typecheck, lint and every component test green. Total, the
 * omission is a build failure in both packages.
 */
const STATUS_KEY: Record<BoardRideStatus, MessageKey> = {
  requested: 'console.status_requested',
  offered: 'console.status_offered',
  queued: 'console.status_queued',
  accepted: 'console.status_accepted',
  arriving: 'console.status_arriving',
  arrived: 'console.status_arrived',
  in_progress: 'console.status_in_progress',
};

const STATUS_COLOR: Record<BoardRideStatus, string> = {
  requested: 'var(--color-warning)',
  offered: 'var(--color-accent)',
  queued: 'var(--color-accent)',
  accepted: 'var(--color-success)',
  arriving: 'var(--color-success)',
  arrived: 'var(--color-success)',
  in_progress: 'var(--color-success)',
};

/**
 * The words for a car of an order that is not in `rides`: it ended, or the
 * frame could not carry it. Total over `RideStatus`, which is what
 * `orders[].cars` can send.
 */
const CAR_STATUS_KEY: Record<RideStatus, MessageKey> = {
  ...STATUS_KEY,
  scheduled: 'console.queue_requested',
  completed: 'trip_status.provided',
  settled: 'trip_status.provided',
  cancelled_by_rider: 'trip_status.cancelled',
  cancelled_by_driver: 'trip_status.cancelled',
  cancelled_by_dispatcher: 'trip_status.cancelled',
  cancelled_by_system: 'trip_status.cancelled',
};

const ACTIVE = new Set<RideStatus>(ACTIVE_DRIVER_RIDE_STATUSES);

/**
 * Where the cascade strip is drawn — the same two statuses the «Piedāvāti»
 * bucket holds.
 *
 * The frame carries a `cascade` for a `requested` ride that has already been
 * tried and dropped (attempts > 0, nobody holding), which is honest wire data
 * and a real distinction. It is deliberately not drawn: AC #15 scopes the
 * strip to a LIVE cascade, and a row is either counting down or it is Dina's
 * to act on — `dispatch:unclaimed` is what escalates the second case.
 */
const CASCADE_STATUSES = new Set<RideStatus>(['offered', 'queued']);

const rowStyle: React.CSSProperties = {
  display: 'grid',
  gap: 'var(--spacing-xs)',
  padding: 'var(--spacing-sm) var(--spacing-md)',
  borderRadius: 'var(--radius-md)',
  border: '1px solid var(--color-border)',
  background: 'var(--color-bg-surface)',
};

const rowTitleStyle: React.CSSProperties = {
  fontSize: 'var(--font-size-md)',
  fontWeight: 600,
};

const headingStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 'var(--font-size-sm)',
  color: 'var(--color-fg-muted)',
  textTransform: 'uppercase',
};

const listStyle: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gap: 'var(--spacing-sm)',
};

/** What a live ride's row says and offers; the `li` around it is the caller's. */
function RideRowContent({
  ride,
  title,
  buttonPlace,
  serverNowMs,
  onAssign,
  onCancel,
  onShowPin,
}: RowProps &
  Readonly<{
    ride: BoardRide;
    title: string;
    /** What the row's buttons are named by: the pickup, and the car of an order. */
    buttonPlace: string;
  }>) {
  return (
    <>
      <span style={rowTitleStyle}>{title}</span>
      <span
        style={{
          display: 'flex',
          gap: 'var(--spacing-sm)',
          alignItems: 'baseline',
          fontSize: 'var(--font-size-sm)',
        }}
      >
        {/* Status recolors IN PLACE on progress — never a toast (ISA-18.2). */}
        {/* No fallback: the map is total over what the wire can carry, so a
            raw English enum can never reach an LV-only console. */}
        <span style={{ color: STATUS_COLOR[ride.status], fontWeight: 600 }}>
          {formatMessage(LANG, STATUS_KEY[ride.status])}
        </span>
        {ride.driverName !== null && <span>{ride.driverName}</span>}
        {/* STATE, not an alarm (ISA-18.2, apps/dispatch/CLAUDE.md): no flash,
            no live region. Text inside a border, so it never rests on colour
            alone (#275). */}
        {ride.announceArrival && (
          <span
            style={{
              padding: '0 var(--spacing-xs)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)',
            }}
          >
            {formatMessage(LANG, 'console.badge_announce_arrival')}
          </span>
        )}
        <span style={{ color: 'var(--color-fg-muted)' }}>
          {ageOf(serverNowMs, ride.requestedAt)}
        </span>
      </span>
      {/* The zones slice owns WHY this driver and how long they have; this
          slice owns what the row says. Drawn only where a cascade is running
          — an accepted ride's history is not live state. */}
      {ride.cascade !== null && CASCADE_STATUSES.has(ride.status) && (
        <CascadeStrip cascade={ride.cascade} serverNowMs={serverNowMs} />
      )}
      {/* The override slice owns what Dina can DO to a row; this slice owns
          what the row says. See override/row-actions.tsx. */}
      <RideRowActions
        status={ride.status}
        address={buttonPlace}
        bookingChannel={ride.bookingChannel}
        pickupPinRequired={ride.pickupPinRequired}
        onAssign={() => onAssign(ride)}
        onCancel={() => onCancel(ride)}
        onShowPin={() => onShowPin(ride)}
      />
    </>
  );
}

/**
 * One car of an order (#22), live or ended: the same `li` for both, so a car
 * that ends changes in place.
 *
 * Its buttons go when the car's status takes no action or the car ends. A
 * keyboard user on one of them would be dropped to `<body>` and have to tab
 * from the top of the page, so the row takes the focus instead (WCAG 2.4.3).
 */
function OrderCarRow({
  number,
  status,
  ride,
  flash,
  ...row
}: RowProps &
  Readonly<{
    number: number;
    status: RideStatus;
    /** Its ride in the frame's `rides`; undefined when it ended or was cut. */
    ride: BoardRide | undefined;
    flash: boolean;
  }>) {
  const ref = useRef<HTMLLIElement>(null);
  const holdsFocus = useRef(false);
  useEffect(() => {
    if (holdsFocus.current && document.activeElement === document.body) {
      ref.current?.focus();
    }
  });
  const title = formatMessage(LANG, 'console.order_car', { number });
  return (
    <li
      ref={ref}
      tabIndex={-1}
      onFocus={() => {
        holdsFocus.current = true;
      }}
      // Re-read, not set to false: switching to another window also fires a
      // blur, and there the button is still the focused element.
      onBlur={(event) => {
        holdsFocus.current = event.currentTarget.contains(
          document.activeElement,
        );
      }}
      className={flash ? 'console-flash' : undefined}
      style={rowStyle}
    >
      {ride !== undefined ? (
        <RideRowContent
          ride={ride}
          title={title}
          buttonPlace={formatMessage(LANG, 'console.order_car_at', {
            address: ride.pickup.address,
            number,
          })}
          {...row}
        />
      ) : (
        <>
          <span style={rowTitleStyle}>{title}</span>
          <span
            style={{
              fontSize: 'var(--font-size-sm)',
              color: 'var(--color-fg-muted)',
            }}
          >
            {formatMessage(LANG, CAR_STATUS_KEY[status])}
          </span>
        </>
      )}
    </li>
  );
}

/**
 * A multi-car order as one card (#22): where it stands, how many cars are
 * missing, and a row per car. The status and the count are
 * `orderProgressFor`'s, from every car the frame lists. The missing count is
 * STATE, like a ride's status: no flash and no live region (ISA-18.2).
 */
function OrderCard({
  order,
  rides,
  flashRideIds,
  ...row
}: SectionProps & Readonly<{ order: BoardOrder; rides: BoardRide[] }>) {
  const cars = order.cars.map((car) => ({
    ...car,
    ride: rides.find((ride) => ride.rideId === car.rideId),
  }));
  const progress = orderProgressFor(cars);
  const address = cars.find((car) => car.ride)?.ride?.pickup.address;
  return (
    <li style={rowStyle}>
      <h4 style={{ ...rowTitleStyle, margin: 0 }}>{address}</h4>
      <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
        {formatMessage(LANG, `rider.order.${progress.status}`, {
          count: cars.length,
        })}
      </p>
      {progress.missingCars > 0 && (
        <p
          style={{
            margin: 0,
            fontSize: 'var(--font-size-sm)',
            fontWeight: 600,
            color: 'var(--color-warning)',
          }}
        >
          {formatMessage(LANG, 'console.order_missing', {
            count: progress.missingCars,
          })}
        </p>
      )}
      <ul style={listStyle}>
        {cars.map((car, index) => (
          <OrderCarRow
            key={car.rideId}
            number={index + 1}
            status={car.status}
            ride={car.ride}
            // An ended car keeps its alert until Dina acknowledges it, but there
            // is nothing left to claim.
            flash={
              isInStatusSet(BOARD_LIVE_RIDE_STATUSES, car.status) &&
              flashRideIds.has(car.rideId)
            }
            {...row}
          />
        ))}
      </ul>
    </li>
  );
}

function Bucket({
  title,
  rides,
  flashRideIds,
  ...row
}: SectionProps & Readonly<{ title: string; rides: BoardRide[] }>) {
  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-sm)' }}>
      <h3 style={headingStyle}>
        {title} ({rides.length})
      </h3>
      {rides.length === 0 ? (
        <p
          style={{
            margin: 0,
            fontSize: 'var(--font-size-sm)',
            color: 'var(--color-fg-muted)',
          }}
        >
          {formatMessage(LANG, 'console.empty_queue')}
        </p>
      ) : (
        <ul style={listStyle}>
          {rides.map((ride) => (
            <li
              key={ride.rideId}
              className={
                flashRideIds.has(ride.rideId) ? 'console-flash' : undefined
              }
              style={rowStyle}
            >
              <RideRowContent
                ride={ride}
                title={ride.pickup.address}
                buttonPlace={ride.pickup.address}
                {...row}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The ride queue, bucketed requested / offered+queued / active. Flash is
 * driven by ACTIVE UNCLAIMED ALERTS (S9-4), not by mere age — every fresh
 * request has unclaimedSeconds > 0 and flashing them all would bury the one
 * that matters (the alarm-budget rule).
 *
 * A multi-car order (#22) is one card in a section of its own above the
 * buckets, and its cars are in no bucket. The card stays where it is while its
 * cars move on, in the frame's order, so Dina can work through them.
 */
export function RideQueue({
  rides,
  orders,
  ...section
}: SectionProps & Readonly<{ rides: BoardRide[]; orders: BoardOrder[] }>) {
  const inOrder = new Set(
    orders.flatMap((order) => order.cars.map((car) => car.rideId)),
  );
  const single = rides.filter((r) => !inOrder.has(r.rideId));
  const requested = single.filter((r) => r.status === 'requested');
  const offered = single.filter(
    (r) => r.status === 'offered' || r.status === 'queued',
  );
  const active = single.filter((r) => ACTIVE.has(r.status));

  const bucket = (title: MessageKey, bucketRides: BoardRide[]) => (
    <Bucket
      title={formatMessage(LANG, title)}
      rides={bucketRides}
      {...section}
    />
  );

  return (
    <div style={{ display: 'grid', gap: 'var(--spacing-lg)' }}>
      {orders.length > 0 && (
        <section style={{ display: 'grid', gap: 'var(--spacing-sm)' }}>
          <h3 style={headingStyle}>
            {formatMessage(LANG, 'console.queue_orders')} ({orders.length})
          </h3>
          <ul style={listStyle}>
            {orders.map((order) => (
              <OrderCard
                key={order.orderId}
                order={order}
                rides={rides}
                {...section}
              />
            ))}
          </ul>
        </section>
      )}
      {bucket('console.queue_requested', requested)}
      {bucket('console.queue_offered', offered)}
      {bucket('console.queue_active', active)}
    </div>
  );
}
