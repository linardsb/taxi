import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { useEffect } from 'react';
import * as Haptics from 'expo-haptics';
import { AccessibilityInfo, Text } from 'react-native';
import {
  formatMessage,
  driverRideSchema,
  splitFare,
  type DriverRide,
} from '@taxi/shared';
import { ApiError } from '@/features/auth';
import type { RuntimeListener } from '@/features/location';
import { ActiveRideScreen } from './active-ride-screen';
import {
  ActiveRideProvider,
  useActiveRide,
  type ActiveRideContextValue,
} from './use-active-ride';

/**
 * The EFFECT RUNNER and the socket wiring — `active-ride-state.test.ts` owns
 * the decisions. What only a render can reach: the GET on `open`, the GET on
 * every `connect` (the room re-join), the 409 → banner path, the receipt.
 */

const ME = 'd0000000-0000-4000-8000-000000000001';
const RIDE_ID = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';

const mockRequest = jest.fn();
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => ({
    state: {
      status: 'signedIn',
      session: {
        accessToken: 'token',
        user: { id: 'd0000000-0000-4000-8000-000000000001' },
      },
    },
    api: { request: mockRequest },
    signOut: jest.fn(),
    onBeforeSignOut: () => () => undefined,
  }),
}));

const mockListeners: RuntimeListener[] = [];
const mockRuntime = {
  subscribe: jest.fn((listener: RuntimeListener) => {
    mockListeners.push(listener);
    return () => undefined;
  }),
};
jest.mock('@/features/location', () => ({
  getLocationRuntime: () => mockRuntime,
}));

const t = (
  key: Parameters<typeof formatMessage>[1],
  params?: Record<string, string | number>,
) => formatMessage('lv', key, params);

const ride = (over: Partial<DriverRide> = {}): DriverRide =>
  driverRideSchema.parse({
    id: RIDE_ID,
    orderId: '11111111-2222-4333-8444-555555555555',
    status: 'accepted',
    riderId: '99999999-8888-4777-8666-555555555555',
    driverId: ME,
    paymentMethod: 'card',
    request: {
      riderId: '99999999-8888-4777-8666-555555555555',
      pickup: {
        location: { lat: 56.95, lng: 24.11 },
        address: 'Brīvības iela 1',
      },
      destination: { location: { lat: 56.97, lng: 24.18 }, address: 'Teika' },
      paymentMethod: 'card',
    },
    quote: {
      model: 'upfront_fixed',
      currency: 'EUR',
      totalCents: 1240,
      breakdown: { baseCents: 300, distanceCents: 640, timeCents: 300 },
    },
    createdAt: '2026-09-04T10:00:00.000Z',
    updatedAt: '2026-09-04T10:00:00.000Z',
    rider: { displayName: 'Anna', phone: '+37120000003' },
    ...over,
  });

let ctx: ActiveRideContextValue | null = null;
function Probe() {
  const value = useActiveRide();
  useEffect(() => {
    ctx = value;
  });
  return <Text testID="status">{value.state.ride?.status ?? ''}</Text>;
}

type Handlers = Record<string, (payload?: unknown) => void>;
function makeSocket() {
  const handlers: Handlers = {};
  return {
    handlers,
    socket: {
      on: jest.fn((event: string, handler: (payload?: unknown) => void) => {
        handlers[event] = handler;
      }),
      off: jest.fn(),
    },
  };
}

/** The api as the reducer meets it: a GET answers `current`, steps answer per `steps`. */
function apiAnswers(
  current: () => DriverRide,
  steps: Record<string, () => Promise<unknown>> = {},
) {
  mockRequest.mockImplementation((method: string, path: string) => {
    if (method === 'GET') return Promise.resolve(current());
    const step = path.split('/').pop() ?? '';
    return steps[step] ? steps[step]() : Promise.resolve(undefined);
  });
}

async function mount() {
  await render(
    <ActiveRideProvider>
      <ActiveRideScreen />
      <Probe />
    </ActiveRideProvider>,
  );
  await waitFor(() => expect(mockRuntime.subscribe).toHaveBeenCalled());
}

describe('ActiveRideProvider (#15)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListeners.length = 0;
    ctx = null;
  });

  it('open GETs the ride and the screen shows the pickup and the payment pill (expected)', async () => {
    apiAnswers(() => ride());
    await mount();

    await act(async () => ctx!.open(RIDE_ID));

    await screen.findByText(
      t('driver.offer.pickup', { address: 'Brīvības iela 1' }),
    );
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      `/rides/${RIDE_ID}`,
      expect.objectContaining({ schema: expect.anything() }),
    );
    expect(screen.getByTestId('ride-payment')).toHaveTextContent(
      t('driver.ride.payment', { method: t('driver.offer.payment_card') }),
    );
    expect(screen.getByTestId('ride-step')).toHaveTextContent(
      t('driver.ride.step_arriving'),
    );
  });

  it('every socket `connect` re-fires the GET — the room re-join (edge, C1)', async () => {
    apiAnswers(() => ride());
    await mount();
    const { handlers, socket } = makeSocket();
    await act(async () => {
      for (const listener of mockListeners) {
        listener.onSocket?.(
          socket as unknown as Parameters<
            NonNullable<RuntimeListener['onSocket']>
          >[0],
        );
      }
    });
    await act(async () => ctx!.open(RIDE_ID));
    await screen.findByTestId('ride-step');
    const gets = () =>
      mockRequest.mock.calls.filter(([m]: [string]) => m === 'GET').length;
    expect(gets()).toBe(1);

    await act(async () => handlers['connect']!());

    await waitFor(() => expect(gets()).toBe(2));
  });

  it('a 409 on a step shows the api`s code as a banner, keeps the status, and re-reads (failure)', async () => {
    apiAnswers(() => ride(), {
      arriving: () => Promise.reject(new ApiError(409, 'ride_not_accepted')),
    });
    await mount();
    await act(async () => ctx!.open(RIDE_ID));
    await screen.findByTestId('ride-step');

    await fireEvent.press(screen.getByTestId('ride-step'));

    await screen.findByTestId('ride-error');
    expect(
      within(screen.getByTestId('ride-error')).getByText(
        t('driver.error.ride_not_accepted'),
      ),
    ).toBeTruthy();
    expect(screen.getByTestId('status')).toHaveTextContent('accepted');
    // The reconcile read followed the 409.
    expect(
      mockRequest.mock.calls.filter(([m]: [string]) => m === 'GET').length,
    ).toBe(2);
  });

  it('a pinned start POSTs the PIN; a plain step POSTs no body (expected — #258)', async () => {
    const base = ride({ status: 'arrived' });
    const pinned = {
      ...base,
      request: {
        ...base.request,
        options: { ...base.request.options, pickupPin: true },
      },
    };
    apiAnswers(() => pinned);
    await mount();
    await act(async () => ctx!.open(RIDE_ID));
    await screen.findByTestId('pickup-pin-input');

    await fireEvent.changeText(screen.getByTestId('pickup-pin-input'), '0042');
    await fireEvent.press(screen.getByTestId('ride-step'));

    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith(
        'POST',
        `/rides/${RIDE_ID}/start`,
        { body: { pin: '0042' } },
      ),
    );
  });

  it('an un-pinned step still POSTs with no body at all (regression — #258)', async () => {
    apiAnswers(() => ride({ status: 'arrived' }));
    await mount();
    await act(async () => ctx!.open(RIDE_ID));
    await screen.findByTestId('ride-step');

    await fireEvent.press(screen.getByTestId('ride-step'));

    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith(
        'POST',
        `/rides/${RIDE_ID}/start`,
        undefined,
      ),
    );
  });

  it('complete renders the receipt from the split the api returned (expected)', async () => {
    const settled = ride({
      status: 'completed',
      split: splitFare(1240, { pct: 15, source: 'platform_base' }),
    });
    apiAnswers(() => ride({ status: 'in_progress' }), {
      complete: () => Promise.resolve({ ride: settled }),
    });
    await mount();
    await act(async () => ctx!.open(RIDE_ID));
    await screen.findByTestId('ride-step');
    expect(screen.getByTestId('ride-step')).toHaveTextContent(
      t('driver.ride.step_complete'),
    );

    await fireEvent.press(screen.getByTestId('ride-step'));

    await screen.findByTestId('receipt');
    expect(screen.getByTestId('receipt-paid')).toHaveTextContent(/€12\.40/);
    expect(screen.getByTestId('receipt-commission')).toHaveTextContent(
      /€1\.86/,
    );
    expect(screen.getByTestId('receipt-net')).toHaveTextContent(/€10\.54/);
    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      `/rides/${RIDE_ID}/complete`,
      expect.objectContaining({ schema: expect.anything() }),
    );
  });

  it('a socket ride:status for the open ride is parsed and applied; a release ends it (edge)', async () => {
    apiAnswers(() => ride({ status: 'arriving' }));
    await mount();
    const { handlers, socket } = makeSocket();
    await act(async () => {
      for (const listener of mockListeners) {
        listener.onSocket?.(
          socket as unknown as Parameters<
            NonNullable<RuntimeListener['onSocket']>
          >[0],
        );
      }
    });
    await act(async () => ctx!.open(RIDE_ID));
    await screen.findByTestId('ride-step');

    await act(async () =>
      handlers['ride:status']!({
        rideId: RIDE_ID,
        orderId: '11111111-2222-4333-8444-555555555555',
        status: 'requested',
        previousStatus: 'arriving',
        reason: null,
        at: '2026-09-04T10:05:00.000Z',
      }),
    );

    await screen.findByTestId('ended-banner');
    expect(screen.getByTestId('ended-banner')).toHaveTextContent(
      t('driver.ride.released'),
    );
    expect(screen.queryByTestId('ride-step')).toBeNull();
  });

  /**
   * #259 T0 P1/P3: the reducer's effect is the one speaker, so it must say
   * what the silent Banner shows — method and reason included — exactly once.
   */
  it('the payment-changed announce speaks the Banner`s text, once (edge — #259 T0 P1)', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
    try {
      apiAnswers(() => ride({ paymentMethod: 'card' }));
      await mount();

      await act(async () => ctx!.open(RIDE_ID, 'balance'));

      await screen.findByTestId('payment-changed');
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        t('driver.ride.payment_changed', {
          method: t('driver.offer.payment_card'),
        }),
      );
    } finally {
      announce.mockRestore();
    }
  });

  it('a socket cancel speaks the Banner`s text with its reason, once (edge — #259 T0 P3)', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
    try {
      apiAnswers(() => ride({ status: 'arriving' }));
      await mount();
      const { handlers, socket } = makeSocket();
      await act(async () => {
        for (const listener of mockListeners) {
          listener.onSocket?.(
            socket as unknown as Parameters<
              NonNullable<RuntimeListener['onSocket']>
            >[0],
          );
        }
      });
      await act(async () => ctx!.open(RIDE_ID));
      await screen.findByTestId('ride-step');
      announce.mockClear();

      await act(async () =>
        handlers['ride:status']!({
          rideId: RIDE_ID,
          orderId: '11111111-2222-4333-8444-555555555555',
          status: 'cancelled_by_rider',
          previousStatus: 'arriving',
          reason: 'changed plans',
          at: '2026-09-04T10:05:00.000Z',
        }),
      );

      await screen.findByTestId('ended-banner');
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        t('driver.ride.cancelled', { reason: 'changed plans' }).trim(),
      );
    } finally {
      announce.mockRestore();
    }
  });

  describe('the rider`s announce request (#259)', () => {
    const AT = '2026-09-27T10:00:00.000Z';
    const flagged = () => {
      const base = ride({ status: 'arrived' });
      return {
        ...base,
        request: {
          ...base.request,
          options: { ...base.request.options, announceArrival: true },
        },
      };
    };
    async function atArrived() {
      apiAnswers(flagged);
      await mount();
      const { handlers, socket } = makeSocket();
      await act(async () => {
        for (const listener of mockListeners) {
          listener.onSocket?.(
            socket as unknown as Parameters<
              NonNullable<RuntimeListener['onSocket']>
            >[0],
          );
        }
      });
      await act(async () => ctx!.open(RIDE_ID));
      await screen.findByTestId('announce-prompt');
      return handlers;
    }

    it('a socket request shows the notice, buzzes once and is spoken once (expected)', async () => {
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation();
      try {
        const handlers = await atArrived();
        announce.mockClear();

        await act(async () =>
          handlers['ride:announce_requested']!({ rideId: RIDE_ID, at: AT }),
        );

        await screen.findByTestId('announce-requested');
        expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenCalledWith(
          t('driver.ride.announce_requested'),
        );
      } finally {
        announce.mockRestore();
      }
    });

    it('the push leg with the same `at` after the socket adds nothing (edge — the dedupe)', async () => {
      const handlers = await atArrived();
      await act(async () =>
        handlers['ride:announce_requested']!({ rideId: RIDE_ID, at: AT }),
      );
      await screen.findByTestId('announce-requested');

      await act(async () => ctx!.announceRequested(RIDE_ID, AT));

      expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    });

    it('drops a malformed payload with a warning (failure — AC8)', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation();
      try {
        const handlers = await atArrived();

        await act(async () =>
          handlers['ride:announce_requested']!({ rideId: RIDE_ID, at: 'now' }),
        );

        expect(warn).toHaveBeenCalledWith(
          'ride:announce_requested dropped',
          expect.anything(),
        );
        expect(screen.queryByTestId('announce-requested')).toBeNull();
        expect(Haptics.notificationAsync).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });
  });

  /**
   * F3: `loaded` guards ride IDENTITY but not RECENCY, and the provider issues
   * `fetch_ride` from three independent triggers (open, socket connect,
   * foreground) with no sequence number and no abort. The ApiClient timeout is
   * 8 s, so a read issued before a step can answer after it and revert the
   * step on screen. Pressing the reverted button then posts the step the ride
   * has already passed and earns a 409 on a perfectly healthy ride.
   */
  it('a GET that was in flight before a step cannot revert it (edge — overlapping reads)', async () => {
    let releaseStale: (r: DriverRide) => void = () => undefined;
    const stale = new Promise<DriverRide>((resolve) => {
      releaseStale = resolve;
    });
    let getCalls = 0;
    mockRequest.mockImplementation((method: string) => {
      if (method === 'GET') {
        getCalls += 1;
        // The FIRST read answers at once; the second is left hanging.
        return getCalls === 1 ? Promise.resolve(ride()) : stale;
      }
      return Promise.resolve(undefined);
    });
    await mount();
    const { handlers, socket } = makeSocket();
    await act(async () => {
      for (const listener of mockListeners) {
        listener.onSocket?.(
          socket as unknown as Parameters<
            NonNullable<RuntimeListener['onSocket']>
          >[0],
        );
      }
    });
    await act(async () => ctx!.open(RIDE_ID));
    await screen.findByTestId('ride-step');

    // The room re-join puts a second read in flight; it never answers yet.
    await act(async () => handlers['connect']!());
    expect(getCalls).toBe(2);

    // The driver steps while that read is still outstanding.
    await act(async () => {
      fireEvent.press(screen.getByTestId('ride-step'));
    });
    await waitFor(() => expect(ctx!.state.ride?.status).toBe('arriving'));

    // Now the pre-step read answers with the pre-step snapshot.
    await act(async () => {
      releaseStale(ride({ status: 'accepted' }));
      await stale;
    });

    expect(ctx!.state.ride?.status).toBe('arriving');
    expect(screen.getByTestId('status')).toHaveTextContent('arriving');
  });

  describe('the driver’s own cancel (#322)', () => {
    const OWN = t('driver.ride.cancelled_by_driver');
    const BODY = { reasonCode: 'driver_other', reasonText: 'riepa' };
    const { replace } = jest
      .requireMock<{ useRouter: () => { replace: jest.Mock } }>('expo-router')
      .useRouter();
    const calls = (method: string) =>
      mockRequest.mock.calls.filter(([m]: [string]) => m === method);

    let announce: jest.SpyInstance;
    beforeEach(() => {
      announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation();
    });
    afterEach(() => announce.mockRestore());

    /** At arriving, with a live socket and a reason chosen: one tap from sent. */
    async function readyToConfirm() {
      await mount();
      const { handlers, socket } = makeSocket();
      await act(async () => {
        for (const listener of mockListeners) {
          listener.onSocket?.(
            socket as unknown as Parameters<
              NonNullable<RuntimeListener['onSocket']>
            >[0],
          );
        }
      });
      await act(async () => ctx!.open(RIDE_ID));
      await fireEvent.press(await screen.findByTestId('ride-cancel'));
      await fireEvent.press(
        screen.getByRole('button', { name: t('reason.driver_other') }),
      );
      await fireEvent.changeText(
        screen.getByLabelText(t('driver.decline.note_label')),
        'riepa',
      );
      expect(calls('POST')).toEqual([]);
      announce.mockClear();
      return handlers;
    }
    const confirm = () =>
      fireEvent.press(
        screen.getByRole('button', { name: t('driver.cancel.confirm') }),
      );

    it('posts once, is shown and announced once, and done goes home (expected)', async () => {
      apiAnswers(() => ride({ status: 'arriving' }));
      const handlers = await readyToConfirm();

      await confirm();
      await screen.findByTestId('ended-banner');
      await act(async () =>
        handlers['ride:status']!({
          rideId: RIDE_ID,
          orderId: '11111111-2222-4333-8444-555555555555',
          status: 'cancelled_by_driver',
          previousStatus: 'arriving',
          reason: 'riepa',
          at: '2026-09-04T10:05:00.000Z',
        }),
      );

      expect(calls('POST')).toEqual([
        ['POST', `/rides/${RIDE_ID}/cancel`, { body: BODY }],
      ]);
      expect(announce.mock.calls).toEqual([[OWN]]);
      expect(screen.getByTestId('ended-banner')).toHaveTextContent(OWN);

      expect(replace).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('ride-done'));
      expect(replace.mock.calls).toEqual([['/home']]);
    });

    it('recorded but its answer lost: the driver sees it cancelled, never failed (failure)', async () => {
      let recorded = false;
      apiAnswers(
        () => ride({ status: recorded ? 'cancelled_by_driver' : 'arriving' }),
        {
          cancel: () => {
            recorded = true;
            return Promise.reject(new ApiError(0, 'offline'));
          },
        },
      );
      await readyToConfirm();

      await confirm();

      expect(await screen.findByTestId('ended-banner')).toHaveTextContent(OWN);
      expect(screen.queryByText(t('driver.cancel.failed'))).toBeNull();
      // The whole list: a failed banner shown for a moment would be in it.
      expect(announce.mock.calls).toEqual([[OWN]]);
    });

    it('a read issued during the cancel cannot bring the ride back (edge)', async () => {
      apiAnswers(() => ride({ status: 'arriving' }));
      const handlers = await readyToConfirm();
      let answerPost: () => void = () => undefined;
      let answerGet: (r: DriverRide) => void = () => undefined;
      mockRequest.mockImplementation((method: string) =>
        method === 'GET'
          ? new Promise<DriverRide>((resolve) => (answerGet = resolve))
          : new Promise<void>((resolve) => (answerPost = resolve)),
      );
      const readsBefore = calls('GET').length;

      await confirm();
      expect(calls('POST')).toHaveLength(1);
      await act(async () => handlers['connect']!());
      expect(calls('GET')).toHaveLength(readsBefore + 1);
      await act(async () => answerPost());
      await screen.findByTestId('ended-banner');
      await act(async () => answerGet(ride({ status: 'arriving' })));

      expect(screen.getByTestId('ended-banner')).toHaveTextContent(OWN);
      expect(screen.getByTestId('status')).toHaveTextContent(
        'cancelled_by_driver',
      );
      expect(announce.mock.calls).toEqual([[OWN]]);
    });

    it('offline disables the cancel and says why, until the server answers (edge)', async () => {
      apiAnswers(() => ride());
      await mount();
      await act(async () => ctx!.open(RIDE_ID));
      await screen.findByTestId('ride-cancel');
      const tell = (unreachable: boolean) =>
        act(async () => {
          for (const l of mockListeners) l.onUnreachable?.(unreachable);
        });

      await tell(true);
      expect(screen.getByTestId('ride-cancel')).toBeDisabled();
      expect(screen.getByText(t('driver.cancel.offline'))).toBeTruthy();

      await tell(false);
      expect(screen.getByTestId('ride-cancel')).toBeEnabled();
      expect(screen.queryByText(t('driver.cancel.offline'))).toBeNull();
    });
  });
});
