import { act, render, screen, waitFor } from '@testing-library/react-native';
import { RT, type AuthSession } from '@taxi/shared';
import { Text } from 'react-native';
import { STILL_SEARCHING_MS, useRideStatus } from './use-ride-status';

const mockRequest = jest.fn();
const mockOnBeforeSignOut = jest.fn(() => jest.fn());
const mockSession: AuthSession = {
  accessToken: 'tok',
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: {
    id: '8d1f2c3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f',
    phone: '+37126123456',
    role: 'rider',
    language: 'lv',
    createdAt: '2026-08-01T00:00:00.000Z',
  },
};
/**
 * ONE context object, not a fresh literal per call. The real `SessionProvider`
 * memoizes its value and `useCallback`s `signOut`/`onBeforeSignOut`, so the
 * hook's effect deps are stable; a mock that rebuilt them on every render would
 * re-run the effect on its own setState and spin forever.
 */
const mockSessionContext = {
  state: { status: 'signedIn', session: mockSession },
  api: { request: mockRequest },
  signIn: jest.fn(),
  signOut: jest.fn(),
  onBeforeSignOut: mockOnBeforeSignOut,
};
jest.mock('@/features/auth', () => ({
  useSession: () => mockSessionContext,
}));

const mockHandlers = new Map<string, (arg: unknown) => void>();
const makeSocket = () => ({
  // See `socket.test.ts`: returning the object from its own initializer makes
  // tsc infer `any`, and nothing under test chains `.on`.
  on: jest.fn((event: string, fn: (arg: unknown) => void) => {
    mockHandlers.set(event, fn);
  }),
  connect: jest.fn(),
  disconnect: jest.fn(),
  removeAllListeners: jest.fn(),
});
const mockSocket = makeSocket();
const mockCreateSocket = jest.fn(() => mockSocket);
jest.mock('./socket', () => ({ createRiderSocket: () => mockCreateSocket() }));

const RIDE_ID = '2f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const ORDER_ID = '3f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6e';
/** The order of three cars (#22): `RIDE_ID` is car 1. */
const CAR_2 = '4f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const CAR_3 = '5f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
/** Another order of the same rider, of two cars. */
const OTHER_ORDER_ID = '6f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6e';
const OTHER_CAR_1 = '7f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const OTHER_CAR_2 = '8f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
/** Short names, so an assertion on `legs` can be read. */
const CAR_NAMES: Record<string, string> = {
  [RIDE_ID]: 'car1',
  [CAR_2]: 'car2',
  [CAR_3]: 'car3',
  [OTHER_CAR_1]: 'other1',
  [OTHER_CAR_2]: 'other2',
};

// `request` carries the parsed `options` the hook reads (#259); the mock
// hands the object back unparsed, so it must have the parsed shape.
const rideAt = (
  status: string,
  pickupPin: string | null = null,
  announceArrival = false,
  cancelReasonCode: string | null = null,
) => ({
  id: RIDE_ID,
  pickupPin,
  cancelReasonCode,
  status,
  riderId: mockSession.user.id,
  driverId: null,
  paymentMethod: 'card',
  request: { options: { announceArrival } },
  quote: null,
  createdAt: '2026-09-02T00:00:00.000Z',
  updatedAt: '2026-09-02T00:00:00.000Z',
  legs: [] as unknown[],
});

/** A read of a several-car order, answered for its first car. */
const orderAt = (...cars: [id: string, status: string, pin: string][]) => {
  const legs = cars.map(([id, status, pin]) => ({
    ...rideAt(status, pin),
    id,
  }));
  return { ...legs[0]!, legs };
};

const event = (
  status: string,
  previousStatus: string | null,
  cancelReasonCode: string | null = null,
  rideId = RIDE_ID,
  orderId = ORDER_ID,
) => ({
  rideId,
  orderId,
  status,
  previousStatus,
  reason: null,
  cancelReasonCode,
  at: '2026-09-02T00:00:01.000Z',
});

function Probe({
  rideId = RIDE_ID,
  orderId,
}: {
  rideId?: string;
  orderId?: string;
}) {
  const {
    status,
    stillSearching,
    connected,
    joined,
    linkAttempted,
    pickupPin,
    announceArrival,
    cancelReasonCode,
    trackingUrl,
    orderRead,
    legs,
  } = useRideStatus(rideId, orderId);
  return (
    <>
      <Text>{`${status ?? 'none'}|${stillSearching ? 'still' : 'not'}|${
        connected ? 'up' : 'down'
      }`}</Text>
      {/* A SECOND line rather than a fourth field: `joined` answers a
          different question from `connected` — whether the ride-room join
          landed — and folding it into the first string would rewrite every
          assertion in this file into something that no longer reads as a
          status. */}
      <Text>{`joined:${joined ? 'yes' : 'no'}`}</Text>
      <Text>{`tried:${linkAttempted ? 'yes' : 'no'}`}</Text>
      <Text>{`pin:${pickupPin ?? 'none'}`}</Text>
      <Text>{`announce:${announceArrival ? 'on' : 'off'}`}</Text>
      <Text>{`why:${cancelReasonCode ?? 'none'}`}</Text>
      <Text>{`url:${trackingUrl ?? 'none'}`}</Text>
      <Text>{`order:${orderRead ? 'read' : 'unread'}`}</Text>
      <Text>{`legs:${legs
        .map(
          (leg) =>
            `${CAR_NAMES[leg.rideId] ?? leg.rideId}=${leg.status}/${leg.pickupPin ?? 'none'}`,
        )
        .join(' ')}`}</Text>
    </>
  );
}

describe('useRideStatus', () => {
  beforeEach(() => {
    mockHandlers.clear();
    mockRequest.mockReset();
    mockSocket.connect.mockClear();
    mockSocket.disconnect.mockClear();
    mockCreateSocket.mockReset();
    mockCreateSocket.mockReturnValue(mockSocket);
    // `rideSchema` parses the read, so a plain object is enough here.
    mockRequest.mockResolvedValue(rideAt('requested'));
  });

  it('reads the ride once on mount, then follows ride:status (expected)', async () => {
    await render(<Probe />);

    // The REST read is also the FIRST frame — the screen has a status before
    // any event arrives, rather than an empty line.
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      `/rides/${RIDE_ID}`,
      expect.anything(),
    );
    await screen.findByText('requested|not|down');

    await act(async () => {
      mockHandlers.get('connect')!(undefined);
      mockHandlers.get(RT.rideStatus)!(event('accepted', 'requested'));
    });

    await screen.findByText('accepted|not|up');
  });

  it('applies arrived, so the screen can say the car is here (expected — #135)', async () => {
    // #135 stopped the `driver_arrived` SMS for app bookings, which makes THIS
    // the path that replaces it: the screen's «Auto ir klāt» is only reachable
    // if the hook actually delivers `arrived`. `statusKey()` mapping the status
    // to the string is asserted in `status-screen.test.tsx`; without this test
    // the two halves are each green while the rider is still told nothing.
    //
    // There is no allowlist between the wire and `status` — the handler
    // `safeParse`s against `rideStatusEventSchema` (`status: z.enum(
    // RIDE_STATUSES)`, no narrowing) and calls `apply` — so this pins the
    // absence of one as much as the presence of the value.
    await render(<Probe />);
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));

    await act(async () => {
      mockHandlers.get('connect')!(undefined);
      mockHandlers.get(RT.rideStatus)!(event('accepted', 'requested'));
    });
    await screen.findByText('accepted|not|up');

    await act(async () => {
      mockHandlers.get(RT.rideStatus)!(event('arrived', 'arriving'));
    });

    await screen.findByText('arrived|not|up');
  });

  it('refetches on EVERY connect, the opening one included (edge — E7, C1)', async () => {
    await render(<Probe />);
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));

    await act(async () => mockHandlers.get('connect')!(undefined));

    // THE READ IS THE JOIN (`RidesService.findForRider`). Skipping it on the
    // opening connect — which an earlier `if (seenConnect)` guard did — leaves
    // the socket in no ride room at all: `notifyRider`'s join ran inside
    // `POST /rides`, before this socket existed. A saved round trip is not
    // worth a screen that never updates.
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));

    mockRequest.mockResolvedValue(rideAt('accepted'));
    await act(async () => mockHandlers.get('disconnect')!(undefined));
    await act(async () => mockHandlers.get('connect')!(undefined));

    // And on every later one: a reconnect gets a new socket, which the old
    // membership does not follow.
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(3));
    await screen.findByText('accepted|not|up');
  });

  it('drops a read that resolves after a newer event (failure)', async () => {
    let settle: (ride: unknown) => void = () => undefined;
    await render(<Probe />);
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
    await screen.findByText('requested|not|down');

    // The connect read is held open, so the socket event beats it home.
    mockRequest.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    await act(async () => mockHandlers.get('connect')!(undefined));
    await act(async () =>
      mockHandlers.get(RT.rideStatus)!(event('accepted', 'requested')),
    );
    await screen.findByText('accepted|not|up');

    // The snapshot was taken BEFORE the transition. Status can move backward
    // (E8), so nothing about the values says which is newer — only the order.
    await act(async () => settle(rideAt('requested')));

    expect(screen.getByText('accepted|not|up')).toBeTruthy();
  });

  it('keeps the PIN when a ride:status event lands before the read resolves (edge — #258 E1)', async () => {
    // Both cold-start reads held open, so `offered` beats them home — the
    // normal order right after booking. The staleness guard drops their
    // STATUS; it must not drop the PIN, which never changes.
    const settles: ((ride: unknown) => void)[] = [];
    mockRequest.mockImplementation(
      () => new Promise((resolve) => settles.push(resolve)),
    );
    await render(<Probe />);
    await act(async () => mockHandlers.get('connect')!(undefined));
    await act(async () =>
      mockHandlers.get(RT.rideStatus)!(event('offered', 'requested')),
    );
    await screen.findByText('offered|not|up');

    await act(async () => {
      for (const settle of settles) settle(rideAt('requested', '0042'));
    });

    expect(screen.getByText('pin:0042')).toBeTruthy();
    expect(screen.getByText('offered|not|up')).toBeTruthy();
  });

  it('exposes the arrival-announce opt-in from the read (expected — #259)', async () => {
    mockRequest.mockResolvedValue(rideAt('arrived', null, true));
    await render(<Probe />);

    await screen.findByText('announce:on');
  });

  it('keeps the announce flag when an event beats the read (edge — #259)', async () => {
    const settles: ((ride: unknown) => void)[] = [];
    mockRequest.mockImplementation(
      () => new Promise((resolve) => settles.push(resolve)),
    );
    await render(<Probe />);
    await act(async () => mockHandlers.get('connect')!(undefined));
    await act(async () =>
      mockHandlers.get(RT.rideStatus)!(event('arrived', 'arriving')),
    );

    await act(async () => {
      for (const settle of settles) settle(rideAt('arriving', null, true));
    });

    expect(screen.getByText('announce:on')).toBeTruthy();
    expect(screen.getByText('arrived|not|up')).toBeTruthy();
  });

  it("takes the driver's cancel reason from the event, and a stale read does not clear it (expected + edge — #326)", async () => {
    const settles: ((ride: unknown) => void)[] = [];
    mockRequest.mockImplementation(
      () => new Promise((resolve) => settles.push(resolve)),
    );
    await render(<Probe />);
    await act(async () => mockHandlers.get('connect')!(undefined));
    await act(async () =>
      mockHandlers.get(RT.rideStatus)!(
        event('cancelled_by_driver', 'accepted', 'driver_vehicle_problem'),
      ),
    );
    await screen.findByText('why:driver_vehicle_problem');

    await act(async () => {
      for (const settle of settles) settle(rideAt('accepted'));
    });

    expect(screen.getByText('cancelled_by_driver|not|up')).toBeTruthy();
    expect(screen.getByText('why:driver_vehicle_problem')).toBeTruthy();
  });

  it("takes the driver's cancel reason from the read alone: a cold start from the push (edge — #326)", async () => {
    mockRequest.mockResolvedValue(
      rideAt('cancelled_by_driver', null, false, 'driver_vehicle_problem'),
    );
    await render(<Probe />);

    await screen.findByText('cancelled_by_driver|not|down');
    expect(screen.getByText('why:driver_vehicle_problem')).toBeTruthy();
  });

  it('has no PIN for a ride booked without one (expected — #258)', async () => {
    await render(<Probe />);
    await screen.findByText('requested|not|down');

    expect(screen.getByText('pin:none')).toBeTruthy();
  });

  it('follows a status that moves BACKWARD (edge — E8)', async () => {
    await render(<Probe />);
    await act(async () => {
      mockHandlers.get('connect')!(undefined);
      mockHandlers.get(RT.rideStatus)!(event('accepted', 'requested'));
    });
    await screen.findByText('accepted|not|up');

    // #19's dispatcher release emits `accepted → requested`. A consumer that
    // ratcheted would be wrong on this event.
    await act(async () =>
      mockHandlers.get(RT.rideStatus)!(event('requested', 'accepted')),
    );

    await screen.findByText('requested|not|up');
  });

  it('says "still searching" after a minute in requested, never "no drivers" (edge — E3)', async () => {
    jest.useFakeTimers({
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
    });
    try {
      await render(<Probe />);
      await waitFor(() => expect(mockRequest).toHaveBeenCalled());
      await screen.findByText('requested|not|down');

      await act(async () => {
        jest.advanceTimersByTime(STILL_SEARCHING_MS);
      });

      await screen.findByText('requested|still|down');
    } finally {
      jest.useRealTimers();
    }
  });

  describe('the search minute, to the millisecond', () => {
    beforeEach(() =>
      jest.useFakeTimers({
        doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
      }),
    );
    afterEach(() => jest.useRealTimers());

    // No `findBy`/`waitFor` here: under fake timers they can move the clock.
    const advance = (ms: number) =>
      act(async () => {
        jest.advanceTimersByTime(ms);
      });
    const hear = (status: string, previousStatus: string) =>
      act(async () =>
        mockHandlers.get(RT.rideStatus)!(event(status, previousStatus)),
      );

    it.each(['offered', 'queued'])(
      'runs on through %s, from the first read (edge)',
      async (status) => {
        await render(<Probe />);
        await advance(0);
        expect(screen.getByText('requested|not|down')).toBeTruthy();

        await advance(30_000);
        await hear(status, 'requested');
        await advance(29_999);
        expect(screen.getByText(`${status}|not|down`)).toBeTruthy();
        await advance(1);
        expect(screen.getByText(`${status}|still|down`)).toBeTruthy();
      },
    );

    it('starts over when an accepted ride is released (edge — E8)', async () => {
      await render(<Probe />);
      await advance(0);
      await advance(60_000);
      expect(screen.getByText('requested|still|down')).toBeTruthy();

      await hear('accepted', 'requested');
      expect(screen.getByText('accepted|not|down')).toBeTruthy();
      await hear('requested', 'accepted');
      expect(screen.getByText('requested|not|down')).toBeTruthy();

      await advance(59_999);
      expect(screen.getByText('requested|not|down')).toBeTruthy();
      await advance(1);
      expect(screen.getByText('requested|still|down')).toBeTruthy();
    });
  });

  it('ignores an event for a different ride and an unparseable payload (failure)', async () => {
    await render(<Probe />);
    await screen.findByText('requested|not|down');

    await act(async () => {
      mockHandlers.get(RT.rideStatus)!({
        ...event('accepted', 'requested'),
        rideId: '9f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6f',
      });
      mockHandlers.get(RT.rideStatus)!({ nonsense: true });
    });

    expect(screen.getByText('requested|not|down')).toBeTruthy();
  });

  it('registers a sign-out hook so the socket dies while the token is still valid (edge)', async () => {
    mockOnBeforeSignOut.mockClear();
    await render(<Probe />);

    expect(mockOnBeforeSignOut).toHaveBeenCalledTimes(1);
  });

  it('retries a FAILED connect read, and is not "joined" until one lands (failure)', async () => {
    jest.useFakeTimers({
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
    });
    try {
      await render(<Probe />);
      await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));

      // The read is the JOIN. `connect` fires once per connection, so a read
      // that fails with nothing retrying it leaves the socket UP and DEAF —
      // and `connected` alone would tell the rider everything is fine.
      mockRequest.mockRejectedValueOnce(new Error('offline'));
      await act(async () => mockHandlers.get('connect')!(undefined));
      await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));

      await screen.findByText('joined:no');
      // CONTROL: the transport really is up, which is exactly the state that
      // used to be reported as healthy.
      expect(screen.getByText('requested|not|up')).toBeTruthy();

      mockRequest.mockResolvedValue(rideAt('accepted'));
      await act(async () => {
        jest.advanceTimersByTime(1_000);
      });

      await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(3));
      await screen.findByText('joined:yes');
    } finally {
      jest.useRealTimers();
    }
  });

  it('is not "joined" on the mount read alone — that read joins no socket (edge)', async () => {
    await render(<Probe />);
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));

    // `joinRideRoom` moves the sockets alive when it runs, and on the mount
    // read there are none: the socket has not connected yet. Treating that
    // read as the join would clear the banner before anything was in a room.
    await screen.findByText('joined:no');
  });

  it('keeps the NEWER of two reads in flight, whichever answers last (failure)', async () => {
    let settleMount: (ride: unknown) => void = () => undefined;
    mockRequest.mockReturnValueOnce(
      new Promise((resolve) => {
        settleMount = resolve;
      }),
    );

    await render(<Probe />);
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));

    // The connect read is issued second and answers first, with the newer
    // snapshot.
    mockRequest.mockResolvedValueOnce(rideAt('accepted'));
    await act(async () => mockHandlers.get('connect')!(undefined));
    await screen.findByText('accepted|not|up');

    // Now the MOUNT read lands, holding the older snapshot. No event has been
    // applied, so the `applied` counter cannot separate them — status moves
    // backward legitimately (E8), so only the issue order can.
    await act(async () => settleMount(rideAt('requested')));

    expect(screen.getByText('accepted|not|up')).toBeTruthy();
  });

  describe('linkAttempted — when a missing link is news (PR #293 F1)', () => {
    it('is false on the first frame, and a landed join sets it (expected)', async () => {
      await render(<Probe />);
      await screen.findByText('requested|not|down');
      // The mount read has landed and nothing has tried the link yet: a
      // «reconnecting» spoken now would be about a link never lost.
      expect(screen.getByText('tried:no')).toBeTruthy();

      await act(async () => mockHandlers.get('connect')!(undefined));
      await screen.findByText('joined:yes');
      expect(screen.getByText('tried:yes')).toBeTruthy();
    });

    it('a first join read that fails sets it, with the socket up (failure)', async () => {
      await render(<Probe />);
      await screen.findByText('requested|not|down');

      mockRequest.mockRejectedValueOnce(new Error('offline'));
      await act(async () => mockHandlers.get('connect')!(undefined));

      await screen.findByText('tried:yes');
      expect(screen.getByText('joined:no')).toBeTruthy();
    });

    it('a mount read that fails sets it before any socket connects (failure — api down)', async () => {
      mockRequest.mockRejectedValueOnce(new Error('offline'));
      await render(<Probe />);

      await screen.findByText('tried:yes');
      expect(screen.getByText('none|not|down')).toBeTruthy();
    });

    it('a socket connect_error sets it while REST is up (failure — socket server down)', async () => {
      await render(<Probe />);
      await screen.findByText('requested|not|down');
      expect(screen.getByText('tried:no')).toBeTruthy();

      await act(async () =>
        mockHandlers.get('connect_error')!(new Error('xhr poll error')),
      );

      await screen.findByText('tried:yes');
    });

    it('another ride starts unattempted again (edge)', async () => {
      const view = await render(<Probe />);
      await act(async () => mockHandlers.get('connect')!(undefined));
      await screen.findByText('tried:yes');

      await view.rerender(
        <Probe rideId="9f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6f" />,
      );

      await screen.findByText('tried:no');
    });
  });

  describe('an order of several cars (#22)', () => {
    /** The next read stays open until the returned function answers it. */
    const holdNextRead = () => {
      let answer!: (ride: unknown) => void;
      mockRequest.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      return (ride: unknown) => answer(ride);
    };
    const hear = (...args: Parameters<typeof event>) =>
      act(async () => mockHandlers.get(RT.rideStatus)!(event(...args)));

    it('an event for the shown car does not cost the others their read (failure)', async () => {
      mockRequest.mockResolvedValueOnce(
        orderAt(
          [RIDE_ID, 'requested', '1111'],
          [CAR_2, 'requested', '2222'],
          [CAR_3, 'arriving', '3333'],
        ),
      );
      await render(<Probe orderId={ORDER_ID} />);
      await screen.findByText('requested|not|down');

      const answer = holdNextRead();
      await act(async () => mockHandlers.get('connect')!(undefined));
      await hear('accepted', 'requested');
      await act(async () =>
        answer(
          orderAt(
            [RIDE_ID, 'requested', '1111'],
            [CAR_2, 'requested', '2222'],
            [CAR_3, 'arrived', '3333'],
          ),
        ),
      );

      // Stale for car 1 only: this read is the one news of car 3.
      expect(screen.getByText('accepted|not|up')).toBeTruthy();
      expect(
        screen.getByText(
          'legs:car1=accepted/1111 car2=requested/2222 car3=arrived/3333',
        ),
      ).toBeTruthy();
    });

    it('an event for another car before the first read keeps its status, and the read gives its PIN (edge)', async () => {
      const answer = holdNextRead();
      await render(<Probe orderId={ORDER_ID} />);
      await hear('accepted', 'requested', null, CAR_2);
      // No read yet, so the screen cannot say which car that was.
      expect(screen.getByText('order:unread')).toBeTruthy();
      expect(screen.getByText('legs:')).toBeTruthy();

      await act(async () =>
        answer(
          orderAt(
            [RIDE_ID, 'offered', '1111'],
            [CAR_2, 'requested', '2222'],
            [CAR_3, 'requested', '3333'],
          ),
        ),
      );

      // The api's order too, though car 2 was heard of first.
      expect(
        screen.getByText(
          'legs:car1=offered/1111 car2=accepted/2222 car3=requested/3333',
        ),
      ).toBeTruthy();
    });

    it("follows every car of the order, and no other order's (expected + edge)", async () => {
      mockRequest.mockResolvedValue(
        orderAt(
          [RIDE_ID, 'requested', '1111'],
          [CAR_2, 'offered', '2222'],
          [CAR_3, 'arriving', '3333'],
        ),
      );
      await render(<Probe orderId={ORDER_ID} />);
      await act(async () => mockHandlers.get('connect')!(undefined));
      await screen.findByText('joined:yes');

      await hear('accepted', 'offered', null, CAR_2);
      // Booked meanwhile: the server joins this socket to its rides too.
      await hear('arrived', 'arriving', null, OTHER_CAR_1, OTHER_ORDER_ID);

      expect(screen.getByText('requested|not|up')).toBeTruthy();
      expect(
        screen.getByText(
          'legs:car1=requested/1111 car2=accepted/2222 car3=arriving/3333',
        ),
      ).toBeTruthy();
    });

    it('shows another car of the order at once, with no read and no new socket (expected)', async () => {
      mockRequest.mockResolvedValue(
        orderAt([RIDE_ID, 'requested', '1111'], [CAR_2, 'arriving', '2222']),
      );
      const view = await render(<Probe orderId={ORDER_ID} />);
      await act(async () => mockHandlers.get('connect')!(undefined));
      await screen.findByText('requested|not|up');
      expect(screen.getByText('pin:1111')).toBeTruthy();
      expect(mockRequest).toHaveBeenCalledTimes(2);

      await view.rerender(<Probe rideId={CAR_2} orderId={ORDER_ID} />);

      expect(screen.getByText('arriving|not|up')).toBeTruthy();
      expect(screen.getByText('pin:2222')).toBeTruthy();
      expect(mockRequest).toHaveBeenCalledTimes(2);
      expect(mockCreateSocket).toHaveBeenCalledTimes(1);
      expect(mockSocket.disconnect).not.toHaveBeenCalled();
    });

    it('a push tap to another order reads THAT ride, on a new socket (edge)', async () => {
      const nextSocket = makeSocket();
      mockCreateSocket
        .mockReturnValueOnce(mockSocket)
        .mockReturnValueOnce(nextSocket);
      mockRequest.mockResolvedValueOnce(
        orderAt([RIDE_ID, 'requested', '1111'], [CAR_2, 'arriving', '2222']),
      );
      const view = await render(<Probe orderId={ORDER_ID} />);
      await screen.findByText('order:read');

      const answer = holdNextRead();
      await view.rerender(
        <Probe rideId={OTHER_CAR_1} orderId={OTHER_ORDER_ID} />,
      );

      expect(mockRequest).toHaveBeenCalledTimes(2);
      expect(mockRequest).toHaveBeenLastCalledWith(
        'GET',
        `/rides/${OTHER_CAR_1}`,
        expect.anything(),
      );
      expect(mockCreateSocket).toHaveBeenCalledTimes(2);
      expect(mockSocket.disconnect).toHaveBeenCalledTimes(1);
      expect(nextSocket.connect).toHaveBeenCalledTimes(1);
      expect(nextSocket.disconnect).not.toHaveBeenCalled();
      // Nothing of the first order is shown as the second's.
      expect(screen.getByText('none|not|down')).toBeTruthy();
      expect(screen.getByText('order:unread')).toBeTruthy();
      expect(screen.getByText('legs:')).toBeTruthy();

      await act(async () =>
        answer(
          orderAt(
            [OTHER_CAR_1, 'accepted', '4444'],
            [OTHER_CAR_2, 'offered', '5555'],
          ),
        ),
      );
      expect(screen.getByText('order:read')).toBeTruthy();
      expect(
        screen.getByText('legs:other1=accepted/4444 other2=offered/5555'),
      ).toBeTruthy();
    });
  });

  describe('the share link (#17)', () => {
    const URL_1 = 'https://sakta.lv/t/aaaaaaaaaaaaaaaa';
    const URL_2 = 'https://sakta.lv/t/bbbbbbbbbbbbbbbb';

    it("exposes the read's trackingUrl, and keeps it across a ride:status event (expected)", async () => {
      mockRequest.mockResolvedValue({
        ...rideAt('requested'),
        trackingUrl: URL_1,
      });
      await render(<Probe />);
      await screen.findByText(`url:${URL_1}`);

      // No `connect`: that would re-read and bring the link back by itself.
      await act(async () =>
        mockHandlers.get(RT.rideStatus)!(event('accepted', 'requested')),
      );

      await screen.findByText('accepted|not|down');
      expect(screen.getByText(`url:${URL_1}`)).toBeTruthy();
      expect(mockRequest).toHaveBeenCalledTimes(1);
    });

    it('has no link before the read, and none for a ride read with a null one (failure — a legacy ride)', async () => {
      let answer!: (ride: unknown) => void;
      mockRequest.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      await render(<Probe />);
      expect(screen.getByText('url:none')).toBeTruthy();

      await act(async () =>
        answer({ ...rideAt('requested'), trackingUrl: null }),
      );

      await screen.findByText('requested|not|down');
      expect(screen.getByText('url:none')).toBeTruthy();
    });

    it('shows each car of an order its own link (edge — #22)', async () => {
      const read = orderAt(
        [RIDE_ID, 'requested', '1111'],
        [CAR_2, 'arriving', '2222'],
      );
      mockRequest.mockResolvedValue({
        ...read,
        trackingUrl: URL_1,
        legs: [
          { ...read.legs[0]!, trackingUrl: URL_1 },
          { ...read.legs[1]!, trackingUrl: URL_2 },
        ],
      });
      const view = await render(<Probe orderId={ORDER_ID} />);
      await screen.findByText(`url:${URL_1}`);

      await view.rerender(<Probe rideId={CAR_2} orderId={ORDER_ID} />);

      expect(screen.getByText(`url:${URL_2}`)).toBeTruthy();
    });
  });
});
