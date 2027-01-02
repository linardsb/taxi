import {
  DRIVER_IDENTITY_VISIBLE_STATUSES,
  isInStatusSet,
  isWaitingForDriver,
  RT,
  riderRideSchema,
  rideStatusEventSchema,
  type CancelReasonCode,
  type RideStatus,
} from '@taxi/shared';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '@/features/auth';
import { createRiderSocket } from './socket';

/**
 * When the rider is told the search is still running. 60 s.
 *
 * `derived`, at HEAD: the cascade is `MAX_OFFER_ATTEMPTS = 5`
 * (`dispatch.policy.ts:35`) × `offerTimeoutSeconds`, whose configured default is
 * 20 s (`platformConfigSchema`) — so a ride can move between `requested` and
 * `offered` for up to 5 × 20 = **100 s** of offers, the sweeper's 1 s ticks not
 * counted. 60 s is three whole offer windows (3 × 20).
 *
 * Deliberately BELOW those 100 s rather than above them. The plan's
 * first reading was to clear the whole cascade so the message could not fire
 * "while a driver is deciding" — but this message does not claim failure, and
 * 100 s of silence is the worse outcome for a rider with no visual spinner to
 * watch. This line must never say "no drivers found": at 60 s the search is
 * still running, and `dispatch:unclaimed` goes to Dina's board, not to the ride
 * room. A search that does end arrives as a cancelled ride with its reason (#326).
 */
export const STILL_SEARCHING_MS = 60_000;

/**
 * How long a FAILED read waits before trying again, and the ceiling it doubles
 * up to. 1 s → 30 s.
 *
 * The read is not a refresh — it is the JOIN (`RidesService.findForRider`). A
 * read that fails therefore leaves the socket connected and DEAF: `connect` has
 * already fired and will not fire again while the connection holds, so without
 * a retry the screen sits silent for the life of that socket while reporting
 * itself live. The ceiling matches `socket.ts`'s `reconnectionDelayMax`: both
 * are recovering from the same outage, and there is no reason for one to hammer
 * while the other backs off.
 */
export const READ_RETRY_MS = 1_000;
export const READ_RETRY_MAX_MS = 30_000;

/** What the screen knows of one car (#22: an order has several). */
interface CarState {
  status: RideStatus | null;
  previousStatus: RideStatus | null;
  /**
   * Why the ride was cancelled, when the api says the rider may read it (#326).
   * It belongs to `status` and always changes with it.
   */
  cancelReasonCode: CancelReasonCode | null;
  /**
   * The rider's pickup PIN (#258), or null when they did not opt in. From the
   * REST read only — no socket event carries it.
   */
  pickupPin: string | null;
  /**
   * Whether the rider opted in to the arrival-announce protocol (#259), from
   * the REST read's `request.options`. Like the PIN, it never changes.
   */
  announceArrival: boolean;
  /**
   * The ride's tracking token (#63), or null for a legacy ride that never got
   * one. From the REST read, like the PIN; it is what the live ETA (#17) reads
   * `GET /track/:token` with, so the rider app has no second position source.
   */
  trackingToken: string | null;
  /** The car's share link (#17), built by the api; null for a legacy ride. */
  trackingUrl: string | null;
  /** Counts every applied event and read, a repeated status included (#326). */
  revision: number;
  /**
   * The `revision` at which the ride last had no driver to show. Counted here,
   * where each event is handled: `accepted → requested → accepted` can land in
   * one render, and then no reader of `status` sees the release (#326).
   */
  unassignedAt: number;
  /**
   * The driver named by the newest applied read, or null when the ride has
   * none to show or no read has named one since it had none. Events carry no
   * driver, so an event leaves it, and it can name a driver swapped out since
   * (#326).
   */
  driverId: string | null;
  /** The `revision` at which a read last set `driverId`: how old that name is. */
  driverReadAt: number;
}

/** The live link: one per order, whichever car is shown. */
interface LinkState {
  connected: boolean;
  /**
   * Whether THIS socket is in the ride room — that is, whether a read issued
   * after the current `connect` has come back.
   *
   * `connected` cannot answer it. The join is a separate HTTP request
   * (`GET /rides/:rideId`), so a socket can be perfectly connected and hear
   * nothing because that one request failed. Keeping the two apart is what
   * stops the screen reassuring a rider it is live while no event can reach it.
   */
  joined: boolean;
  /**
   * Whether the live link has been TRIED: a join has landed, a read has
   * failed, or the socket reported `connect_error`. Never cleared for the
   * order. Before it, `!joined` means "not up yet", which is not news; after
   * it, a missing link is a drop or a first link that failed, and the screen
   * speaks it (PR #293 F1). Without it, every open spoke «Atjaunojam
   * savienojumu…» on the first frame, before there was a link to lose.
   */
  linkAttempted: boolean;
}

/** One car of a multi-car order, as the order's list shows it (#22). */
export interface OrderLeg {
  rideId: string;
  status: RideStatus;
  cancelReasonCode: CancelReasonCode | null;
  pickupPin: string | null;
}

/** The car asked for, the link, and the order around it. */
export interface RideStatusState extends CarState, LinkState {
  stillSearching: boolean;
  /**
   * Whether a read of this car's order has been applied. Before one, an empty
   * `legs` does not mean "one car", so the screen cannot yet say which car an
   * event was about.
   */
  orderRead: boolean;
  /** Every car of the order, in the api's order; `[]` for one car or none read. */
  legs: OrderLeg[];
}

const UNKNOWN_CAR: CarState = {
  status: null,
  previousStatus: null,
  cancelReasonCode: null,
  pickupPin: null,
  announceArrival: false,
  trackingToken: null,
  trackingUrl: null,
  revision: 0,
  unassignedAt: 0,
  driverId: null,
  driverReadAt: 0,
};

/**
 * One car after an event or a read. Everything moves in one step: the reason
 * set apart from its status would make the screen speak the cancel twice. Only
 * a read passes `driverId`.
 */
function moved(
  car: CarState,
  to: Pick<CarState, 'previousStatus' | 'cancelReasonCode'> & {
    status: RideStatus;
    driverId?: string | null;
  },
): CarState {
  const revision = car.revision + 1;
  const hasDriver = isInStatusSet(DRIVER_IDENTITY_VISIBLE_STATUSES, to.status);
  return {
    ...car,
    status: to.status,
    previousStatus: to.previousStatus,
    cancelReasonCode: to.cancelReasonCode,
    revision,
    unassignedAt: hasDriver ? car.unassignedAt : revision,
    driverId: !hasDriver
      ? null
      : to.driverId === undefined
        ? car.driverId
        : to.driverId,
    driverReadAt: to.driverId === undefined ? car.driverReadAt : revision,
  };
}

/**
 * The live ride, over the socket, with the room hole patched (D4).
 *
 * ONE SOCKET PER ORDER (#22). `rideId` says which car the caller shows;
 * `orderId` says which order the socket follows. A read returns, and joins,
 * every car of the order, and every event is kept under its own ride id, so
 * showing another car opens nothing and reads nothing. Without an `orderId` (a
 * link typed by hand) the ride id stands in for it: a single ride is an order
 * of one.
 *
 * ON EVERY `connect`, INCLUDING THE FIRST, the ride is refetched over REST —
 * and that read is what puts THIS socket in the ride room, server-side, in
 * `RidesService.findForRider`. `roomsOnConnect()` returns no ride room and
 * `joinRideRoom()` only moves the sockets that exist at the instant it runs, so
 * a socket the server has not been asked about is in no ride room and hears
 * nothing.
 *
 * THE FIRST CONNECT IS THE ONE THAT NEEDS IT MOST, which an earlier
 * `if (seenConnect)` guard here got backwards. `notifyRider`'s `joinRideRoom`
 * runs inside `POST /rides` — strictly BEFORE `booking-screen.tsx` replaces the
 * route and this hook mounts and creates a socket — so the socket that renders
 * the ride was never in its room, and the screen sat on its first frame
 * reporting itself connected. Every later connect needs it for the original
 * reason: a three-second tunnel or a backgrounded app replaces the socket, and
 * the old membership does not follow it.
 *
 * THE READ CAN FAIL, AND THEN NOTHING ELSE WOULD TRY. `connect` fires once per
 * connection, so a single failed read used to mean a socket that stayed up and
 * deaf forever. Failures are retried with backoff for as long as the connection
 * they belong to lasts, and `joined` — set only by a read issued after the
 * current `connect` — is what the screen shows the rider, because `connected`
 * is a claim about the transport and delivery is a claim about the read.
 *
 * TWO READS ON A COLD START, deliberately. The mount read is the first frame
 * and it still runs when the socket never connects at all; the connect read is
 * the join. They are different jobs, and collapsing them would trade a round
 * trip for a race between the response and the socket's handshake.
 *
 * BOTH OF THOSE READS ARE IN FLIGHT AT ONCE, so they are ordered against each
 * other by `issued`/`newestRead` and not only against events. `heard` counts
 * EVENTS; two reads with no event between them both pass a `heard` check, so
 * the later-arriving response would win even when it holds the older snapshot —
 * and the screen would fall back to «Meklējam auto…» on an accepted ride, and
 * announce it. `booking-draft.ts`'s `quoteRequestId` is the monotonic-id half
 * of this rule; `heard` is the event half. Both are needed.
 *
 * `heard` counts PER CAR (#22). One count for the order would let an event for
 * car 1 throw away a whole read, and with it the only news of car 3.
 *
 * STATUS CAN MOVE BACKWARD (E8). #19's dispatcher release emits
 * `accepted → requested`. Nothing here ratchets: the newest event wins, whatever
 * direction it points.
 */
export function useRideStatus(
  rideId: string | null,
  orderId: string | null = null,
): RideStatusState {
  const { api, onBeforeSignOut, signOut, state: sessionState } = useSession();
  // Narrowed here so the effect depends on the token it uses rather than on the
  // whole context object, which changes identity on every state transition.
  const session =
    sessionState.status === 'signedIn' ? sessionState.session : null;
  const [state, setState] = useState<
    LinkState & {
      cars: Record<string, CarState>;
      /** The cars of the newest read, in the api's order; one id for one car. */
      readIds: string[];
    }
  >({
    cars: {},
    readIds: [],
    connected: false,
    joined: false,
    linkAttempted: false,
  });
  const [elapsed, setElapsed] = useState(false);

  // A read may name any car of the order, so it names the one shown now. A ref,
  // or showing another car would re-run the socket effect. Declared ABOVE that
  // effect: effects run in order, and a push tap can change both ids at once.
  const shownRideId = useRef(rideId);
  useEffect(() => {
    shownRideId.current = rideId;
  }, [rideId]);

  const orderKey = rideId === null ? null : (orderId ?? rideId);
  useEffect(() => {
    if (orderKey === null || session === null) return;

    const attempted = () =>
      setState((s) => (s.linkAttempted ? s : { ...s, linkAttempted: true }));

    /**
     * How many `ride:status` events this socket has heard for each car. A read
     * that resolves AFTER one of them is stale FOR THAT CAR and leaves it as it
     * is: the snapshot was taken before the event, and status can move BACKWARD
     * (E8), so which of the two is newer cannot be decided from the statuses
     * themselves.
     */
    const heard = new Map<string, number>();
    /**
     * A monotonic READ id, which is what orders two reads against each other.
     * `heard` cannot: it counts events, and the pair that overlaps on a cold
     * start usually has no event between them.
     */
    let issued = 0;
    let newestRead = 0;
    /**
     * Which connection a read belongs to. `0` is the mount read, which happens
     * before any socket exists — it is a first frame, never a join, so it must
     * not set `joined`.
     */
    let epoch = 0;
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = READ_RETRY_MS;

    const refetch = (readEpoch: number) => {
      const heardAt = new Map(heard);
      const id = ++issued;
      void api
        .request('GET', `/rides/${shownRideId.current ?? ''}`, {
          schema: riderRideSchema,
        })
        .then((ride) => {
          if (disposed) return;
          const read = ride.legs.length > 0 ? ride.legs : [ride];
          const inOrder = id >= newestRead;
          if (inOrder) newestRead = id;
          const fresh = new Set(
            inOrder
              ? read
                  .map((leg) => leg.id)
                  .filter((leg) => heard.get(leg) === heardAt.get(leg))
              : [],
          );
          // The join only happened for a socket that was already connected when
          // the server ran it, which is exactly a read from the live epoch.
          const joins = readEpoch !== 0 && readEpoch === epoch;
          retryDelay = READ_RETRY_MS;
          // One update for the whole order: applied car by car, its status
          // would pass through values no order ever had.
          setState((s) => {
            const cars = { ...s.cars };
            for (const leg of read) {
              // Taken from a STALE read too, null included. The PIN never
              // changes, so a stale read's PIN is still the right one — and the
              // staleness rule drops exactly the read that matters: an
              // `offered` event beating both cold-start reads, the normal order
              // right after booking. Without this the rider would see no PIN
              // until a reconnect, and the driver could lock out a ride the
              // rider could have started. The announce flag (#259) and the
              // tracking token (#17) ride here for the same reason.
              const car: CarState = {
                ...(cars[leg.id] ?? UNKNOWN_CAR),
                pickupPin: leg.pickupPin,
                announceArrival: leg.request.options.announceArrival,
                trackingToken: leg.trackingToken ?? null,
                trackingUrl: leg.trackingUrl ?? null,
              };
              cars[leg.id] = fresh.has(leg.id)
                ? moved(car, {
                    status: leg.status,
                    previousStatus: null,
                    cancelReasonCode: leg.cancelReasonCode,
                    driverId: leg.driverId,
                  })
                : car;
            }
            return {
              ...s,
              cars,
              readIds: read.map((leg) => leg.id),
              joined: s.joined || joins,
              linkAttempted: s.linkAttempted || joins,
            };
          });
        })
        .catch(() => {
          // A read from a superseded connection is not retried — the `connect`
          // that superseded it has already issued its own.
          if (disposed || readEpoch !== epoch) return;
          attempted();
          retryTimer = setTimeout(() => refetch(readEpoch), retryDelay);
          retryDelay = Math.min(retryDelay * 2, READ_RETRY_MAX_MS);
        });
    };

    // The cold start: the REST read is also the FIRST frame, so the screen has
    // a status before any event arrives rather than an empty line — and it is
    // the only frame a rider whose socket never connects will ever get.
    refetch(epoch);

    const socket = createRiderSocket(session.accessToken, {
      onUnauthorized: () => void signOut(),
    });

    socket.on('connect', () => {
      epoch += 1;
      clearTimeout(retryTimer);
      retryDelay = READ_RETRY_MS;
      setState((s) => ({ ...s, connected: true }));
      // ON EVERY connect, the first included: this read is what joins this
      // socket to the ride room server-side, so skipping it leaves the socket
      // deaf rather than merely un-refreshed. See the docblock above.
      refetch(epoch);
    });
    // A socket that cannot connect never fires `connect`, so no read fails
    // either: with REST up and the socket server down, this is the only sign.
    socket.on('connect_error', attempted);
    socket.on('disconnect', () =>
      // `joined` goes with the connection: room membership does not follow a
      // socket the transport replaced.
      setState((s) => ({ ...s, connected: false, joined: false })),
    );
    socket.on(RT.rideStatus, (payload) => {
      const parsed = rideStatusEventSchema.safeParse(payload);
      if (!parsed.success) return;
      const {
        rideId: car,
        status,
        previousStatus,
        cancelReasonCode,
      } = parsed.data;
      heard.set(car, (heard.get(car) ?? 0) + 1);
      setState((s) => ({
        ...s,
        cars: {
          ...s.cars,
          [car]: moved(s.cars[car] ?? UNKNOWN_CAR, {
            status,
            previousStatus,
            cancelReasonCode,
          }),
        },
      }));
    });
    socket.connect();

    // Disconnect while the token is still valid — the same contract the
    // driver's presence layer registers for.
    const unhook = onBeforeSignOut(() => {
      socket.disconnect();
      return Promise.resolve();
    });

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      unhook();
      socket.removeAllListeners();
      socket.disconnect();
      // In the cleanup, not the body (`react-hooks/set-state-in-effect`): an
      // order change must not carry the attempted link onto the next order,
      // whose first frame is silent too. The cars need no reset: each is kept
      // under its own ride id.
      setState((s) => (s.linkAttempted ? { ...s, linkAttempted: false } : s));
    };
  }, [api, onBeforeSignOut, orderKey, session, signOut]);

  const car = (rideId === null ? undefined : state.cars[rideId]) ?? UNKNOWN_CAR;

  // Elapsed time, not a dispatch event: the app has no `dispatch:unclaimed`, so
  // "still looking" is derived from how long the shown car has had no driver. An
  // offer that comes and goes does not restart the minute.
  //
  // The reset lives in the CLEANUP rather than the effect body — partly because
  // `react-hooks/set-state-in-effect` forbids the body, and partly because the
  // cleanup is where it belongs: a driver accepting is what makes the flag
  // stale, and status CAN move backward (E8), so a ride released back to
  // `requested` has to start its minute over rather than inherit the old one.
  const searching = car.status !== null && isWaitingForDriver(car.status);
  useEffect(() => {
    if (!searching) return;
    const timer = setTimeout(() => setElapsed(true), STILL_SEARCHING_MS);
    return () => {
      clearTimeout(timer);
      setElapsed(false);
    };
  }, [searching]);

  // Built from the read's ids, never from every car heard: a second order booked
  // meanwhile joins this socket to its rides too.
  const orderRead = rideId !== null && state.readIds.includes(rideId);
  const legs =
    orderRead && state.readIds.length > 1
      ? state.readIds.flatMap((id) => {
          const { status, cancelReasonCode, pickupPin } =
            state.cars[id] ?? UNKNOWN_CAR;
          return status === null
            ? []
            : [{ rideId: id, status, cancelReasonCode, pickupPin }];
        })
      : [];

  return {
    ...car,
    connected: state.connected,
    joined: state.joined,
    linkAttempted: state.linkAttempted,
    stillSearching: searching && elapsed,
    orderRead,
    legs,
  };
}
