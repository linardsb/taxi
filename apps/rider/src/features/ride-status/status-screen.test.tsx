import {
  act,
  render,
  screen,
  userEvent,
  waitFor,
} from '@testing-library/react-native';
import { formatMessage, type TripCard } from '@taxi/shared';
import { AccessibilityInfo, BackHandler, Share } from 'react-native';
import { ApiError } from '@/features/auth';
import { StatusScreen } from './status-screen';
import type { LiveTracking } from './use-live-tracking';
import type { OrderLeg } from './use-ride-status';

const mockRequest = jest.fn();
const mockSessionContext = {
  state: { status: 'signedOut', session: null },
  api: { request: mockRequest },
  signIn: jest.fn(),
  signOut: jest.fn(),
  onBeforeSignOut: jest.fn(() => jest.fn()),
};
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSessionContext,
}));

const mockStatus = {
  status: 'requested' as string | null,
  previousStatus: null,
  cancelReasonCode: null as string | null,
  stillSearching: false,
  connected: true,
  joined: true,
  linkAttempted: true,
  pickupPin: null as string | null,
  announceArrival: false,
  trackingUrl: null as string | null,
  orderRead: true,
  legs: [] as OrderLeg[],
};
jest.mock('./use-ride-status', () => ({
  useRideStatus: () => mockStatus,
}));

const mockTripCard = { card: null as TripCard | null, failed: false };
jest.mock('./use-trip-card', () => ({ useTripCard: () => mockTripCard }));

const mockLive = { value: null as LiveTracking | null };
jest.mock('./use-live-tracking', () => ({
  useLiveTracking: () => mockLive.value,
}));

// The switch's `GET /rides` would take the answers queued for the cancel.
jest.mock('./use-other-order', () => ({ useOtherOrder: () => null }));

const CARD: TripCard = {
  pickup: 'Hanzas iela, Rīga',
  destination: 'Teika, Rīga',
  totalCents: 1240,
  rates: {
    baseCents: 200,
    perKmCents: 80,
    perMinuteCents: 15,
    minimumFareCents: 350,
  },
  complaintsEmail: 'sudzibas@example.invalid',
  assigned: {
    driverId: '11111111-1111-4111-8111-111111111111',
    carrierName: 'Saktas SIA',
    carrierRegisterNumber: '40001234567',
    driverName: 'Jānis Bērziņš',
    driverPhotoUrl: null,
    driverRegisterNumber: 'TR-123456',
    plate: 'AB1234',
  },
};

const router = jest.requireMock<typeof import('expo-router')>('expo-router');
const { replace, push, setParams } = router.useRouter();

const RIDE_ID = '2f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const t = (
  key: Parameters<typeof formatMessage>[1],
  p?: Record<string, string>,
) => formatMessage('lv', key, p);

describe('StatusScreen', () => {
  let announce: jest.SpyInstance;
  let focusSpy: jest.SpyInstance;
  beforeEach(() => {
    mockRequest.mockReset();
    for (const spy of [replace, push, setParams])
      (spy as jest.Mock).mockReset();
    (router.useIsFocused as jest.Mock).mockReturnValue(true);
    (router.useLocalSearchParams as jest.Mock).mockReturnValue({
      rideId: RIDE_ID,
    });
    Object.assign(mockStatus, {
      status: 'requested',
      cancelReasonCode: null,
      stillSearching: false,
      connected: true,
      joined: true,
      linkAttempted: true,
      pickupPin: null,
      announceArrival: false,
      trackingUrl: null,
      orderRead: true,
      legs: [],
    });
    Object.assign(mockTripCard, { card: null, failed: false });
    mockLive.value = null;
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
    focusSpy = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation();
  });
  afterEach(() => {
    announce.mockRestore();
    focusSpy.mockRestore();
  });

  it('speaks the status, moves focus to the header, and shows one header (expected — a11y 1, 6, 7)', async () => {
    await render(<StatusScreen />);

    expect(screen.getAllByRole('header')).toHaveLength(1);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status-line')).toBeTruthy();
    // A rider with the phone in their pocket must hear this without looking.
    expect(announce).toHaveBeenCalledWith(t('rider.status.searching'));
    // ONCE. A second effect announcing the same line under
    // `rider.a11y.status_changed` made every iOS transition speak twice.
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('says "still searching" and NEVER "no drivers" once the minute has passed (edge — E3)', async () => {
    Object.assign(mockStatus, { stillSearching: true });

    await render(<StatusScreen />);

    // `dispatch:unclaimed` goes to Dina's board, not the ride room, so the app
    // has no basis for claiming the search failed.
    expect(screen.getByText(t('rider.status.still_searching'))).toBeTruthy();
    expect(screen.queryByText(/nav atrast|no drivers/i)).toBeNull();
    // The fifth announce trigger in the spec (property 6): the message is
    // useless to a rider who is not looking at the screen unless it is spoken.
    expect(announce).toHaveBeenCalledWith(t('rider.status.still_searching'));
  });

  it.each([
    ['offered', false, 'Meklējam auto…'],
    ['offered', true, 'Vēl meklējam auto.'],
    ['queued', false, 'Meklējam auto…'],
    ['queued', true, 'Vēl meklējam auto.'],
  ])(
    'opened at %s with stillSearching %s, it says and speaks «%s» (expected)',
    async (status, stillSearching, text) => {
      Object.assign(mockStatus, { status, stillSearching });
      await render(<StatusScreen />);

      expect(screen.getByTestId('status-line')).toHaveTextContent(text);
      expect(announce.mock.calls).toEqual([[text]]);
    },
  );

  it('reads an accepted ride as matched (edge)', async () => {
    Object.assign(mockStatus, { status: 'accepted' });
    await render(<StatusScreen />);
    expect(screen.getByText(t('rider.status.matched'))).toBeTruthy();
  });

  it('says the car is HERE at arrived, and speaks it (expected — #135)', async () => {
    // #135 stopped the `driver_arrived` SMS for app bookings, so this line is
    // the app rider's only arrival signal. Before it existed, `arrived` fell
    // through to `rider.status.matched` and the screen showed the same text it
    // had shown since acceptance — the rider at the kerb was told nothing, on
    // screen or by SMS. The announce assertion is the half that matters: a
    // rider with the phone in their pocket has to HEAR it.
    Object.assign(mockStatus, { status: 'arrived' });
    await render(<StatusScreen />);
    expect(screen.getByText(t('rider.status.arrived'))).toBeTruthy();
    expect(screen.queryByText(t('rider.status.matched'))).toBeNull();
    expect(announce).toHaveBeenCalledWith(t('rider.status.arrived'));
  });

  it('shows the PIN, digit by digit, once a car is found (expected — #258)', async () => {
    Object.assign(mockStatus, { status: 'accepted', pickupPin: '0042' });
    await render(<StatusScreen />);

    const pin = screen.getByTestId('pickup-pin');
    expect(pin.props.accessibilityLabel).toBe('Jūsu PIN kods: 0 0 4 2');
    expect(screen.getByText('Jūsu PIN kods: 0 0 4 2')).toBeTruthy();
  });

  it('speaks the PIN in the one arrival announcement (expected — #258 AC8)', async () => {
    Object.assign(mockStatus, { status: 'arrived', pickupPin: '0042' });
    await render(<StatusScreen />);

    const line = t('rider.status.arrived_pin', { pin: '0 0 4 2' });
    expect(line).toContain('PIN: 0 0 4 2');
    expect(announce).toHaveBeenCalledWith(line);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('hides the PIN once the ride is under way (edge — #258)', async () => {
    Object.assign(mockStatus, { status: 'in_progress', pickupPin: '0042' });
    await render(<StatusScreen />);

    expect(screen.queryByTestId('pickup-pin')).toBeNull();
  });

  it('shows no PIN and the plain arrival line for a ride without one (regression — #258)', async () => {
    Object.assign(mockStatus, { status: 'arrived', pickupPin: null });
    await render(<StatusScreen />);

    expect(screen.queryByTestId('pickup-pin')).toBeNull();
    expect(announce).toHaveBeenCalledWith(t('rider.status.arrived'));
  });

  it('gives each step of the ride its own line, spoken once and in order (expected — #17)', async () => {
    Object.assign(mockStatus, { status: 'accepted', pickupPin: '0042' });
    const { rerender } = await render(<StatusScreen />);
    const line = () => screen.getByTestId('status-line');
    expect(line()).toHaveTextContent('Auto ir atrasts');

    Object.assign(mockStatus, { status: 'arriving' });
    await rerender(<StatusScreen />);
    expect(line()).toHaveTextContent('Šoferis ir ceļā');
    expect(screen.getByTestId('pickup-pin')).toBeTruthy();

    Object.assign(mockStatus, { status: 'arrived' });
    await rerender(<StatusScreen />);
    expect(line()).toHaveTextContent('Auto ir klāt. PIN: 0 0 4 2');

    Object.assign(mockStatus, { status: 'in_progress' });
    await rerender(<StatusScreen />);
    expect(line()).toHaveTextContent('Brauciens ir sācies');

    expect(announce.mock.calls.map(([text]: [string]) => text)).toEqual([
      'Auto ir atrasts',
      'Šoferis ir ceļā',
      'Auto ir klāt. PIN: 0 0 4 2',
      'Brauciens ir sācies',
    ]);
  });

  it('T9 shows the ETA and the position time, and speaks neither (expected — a11y, #17)', async () => {
    // Built from local clock values, so the expected text is a literal in any
    // time zone, and a wrong format or zone on the screen fails it.
    const at = new Date(2026, 11, 31, 9, 5).toISOString();
    Object.assign(mockStatus, { status: 'arriving' });
    mockLive.value = { etaMinutes: 4, positionAt: at, leg: 'pickup' };
    const { rerender } = await render(<StatusScreen />);

    expect(screen.getByTestId('live-eta')).toHaveTextContent(
      'Šoferis būs klāt pēc ~4 min',
    );
    expect(screen.getByTestId('live-position')).toHaveTextContent(
      'Šofera atrašanās vieta atjaunota 09:05',
    );

    // The ETA moves every few seconds; it must never talk over the status.
    mockLive.value = { etaMinutes: 3, positionAt: at, leg: 'pickup' };
    await rerender(<StatusScreen />);
    expect(screen.getByTestId('live-eta')).toHaveTextContent(
      'Šoferis būs klāt pēc ~3 min',
    );
    expect(announce.mock.calls).toEqual([['Šoferis ir ceļā']]);
  });

  it('T10 counts to the destination, and hides both lines once there is no view (edge — #17)', async () => {
    Object.assign(mockStatus, { status: 'in_progress' });
    mockLive.value = {
      etaMinutes: 7,
      positionAt: '2026-12-31T10:15:00.000Z',
      leg: 'destination',
    };
    const { rerender } = await render(<StatusScreen />);
    expect(screen.getByTestId('live-eta')).toHaveTextContent(
      'Galamērķī pēc ~7 min',
    );

    mockLive.value = null;
    await rerender(<StatusScreen />);
    expect(screen.queryByTestId('live-eta')).toBeNull();
    expect(screen.queryByTestId('live-position')).toBeNull();
  });

  it.each([
    ['arriving', 'pickup', 'Šoferis būs klāt nepilnas minūtes laikā'],
    ['in_progress', 'destination', 'Galamērķī nepilnas minūtes laikā'],
  ] as const)(
    'an ETA of 0 at %s to the %s reads «%s» (edge)',
    async (status, leg, text) => {
      Object.assign(mockStatus, { status });
      mockLive.value = {
        etaMinutes: 0,
        positionAt: '2026-12-31T10:15:00.000Z',
        leg,
      };
      await render(<StatusScreen />);

      expect(screen.getByTestId('live-eta')).toHaveTextContent(text);
    },
  );

  it('shows a reconnecting line while the socket is down (edge)', async () => {
    Object.assign(mockStatus, { connected: false, joined: false });
    await render(<StatusScreen />);
    expect(screen.getByText(t('rider.status.reconnecting'))).toBeTruthy();
  });

  it('shows it while CONNECTED but not joined to the ride room (failure)', async () => {
    // The join is a separate request from the handshake, so a socket can be up
    // and hear nothing. Reporting the transport alone is what let this screen
    // reassure a rider it was live while no event could reach it.
    Object.assign(mockStatus, { connected: true, joined: false });
    await render(<StatusScreen />);
    expect(screen.getByText(t('rider.status.reconnecting'))).toBeTruthy();
  });

  describe('the first frame speaks nothing false (PR #293 F1)', () => {
    // The hook's first frame, before any read or join has come back.
    const FIRST_FRAME = {
      status: null,
      connected: false,
      joined: false,
      linkAttempted: false,
    };
    const spoken = () => announce.mock.calls.map(([text]: [string]) => text);

    it('opening at arrived speaks only the arrival line (failure — T24)', async () => {
      Object.assign(mockStatus, FIRST_FRAME);
      const { rerender } = await render(<StatusScreen />);
      Object.assign(mockStatus, {
        status: 'arrived',
        connected: true,
        joined: true,
        linkAttempted: true,
      });
      await rerender(<StatusScreen />);

      expect(spoken()).toEqual([t('rider.status.arrived')]);
    });

    it('opening at requested still speaks the search line once (edge — the text does not change)', async () => {
      Object.assign(mockStatus, FIRST_FRAME);
      const { rerender } = await render(<StatusScreen />);
      Object.assign(mockStatus, {
        status: 'requested',
        connected: true,
        joined: true,
        linkAttempted: true,
      });
      await rerender(<StatusScreen />);

      expect(spoken()).toEqual([t('rider.status.searching')]);
    });

    it('a drop after a live link speaks the reconnecting line once (expected)', async () => {
      Object.assign(mockStatus, { status: 'accepted' });
      const { rerender } = await render(<StatusScreen />);
      Object.assign(mockStatus, { connected: false, joined: false });
      await rerender(<StatusScreen />);

      const reconnecting = spoken().filter(
        (x) => x === t('rider.status.reconnecting'),
      );
      expect(reconnecting).toHaveLength(1);
    });

    it('a first link that never comes up speaks the reconnecting line once (failure)', async () => {
      Object.assign(mockStatus, FIRST_FRAME);
      const { rerender } = await render(<StatusScreen />);
      expect(spoken()).not.toContain(t('rider.status.reconnecting'));

      Object.assign(mockStatus, { linkAttempted: true });
      await rerender(<StatusScreen />);

      const reconnecting = spoken().filter(
        (x) => x === t('rider.status.reconnecting'),
      );
      expect(reconnecting).toHaveLength(1);
    });
  });

  describe('asking the driver to call out (#259)', () => {
    const button = () =>
      screen.queryByRole('button', {
        name: t('rider.status.request_announce'),
      });
    const spoken = (text: string) =>
      announce.mock.calls.filter(([s]: [string]) => s === text).length;

    it('a flagged ride at arrived offers the button; pressing it POSTs and says sent (expected)', async () => {
      Object.assign(mockStatus, { status: 'arrived', announceArrival: true });
      mockRequest.mockResolvedValue({ ok: true });
      await render(<StatusScreen />);

      expect(button()!.props.accessibilityHint).toBe(
        t('rider.status.request_announce_hint'),
      );
      await userEvent.press(button()!);

      await screen.findByTestId('announce-sent');
      expect(mockRequest).toHaveBeenCalledWith(
        'POST',
        `/rides/${RIDE_ID}/announce-request`,
      );
      expect(spoken(t('rider.status.announce_sent'))).toBe(1);
      // The arrival line is untouched: still the one status announcement.
      expect(screen.getByTestId('status-line')).toHaveTextContent(
        t('rider.status.arrived'),
      );
    });

    it.each([
      ['arriving', true],
      ['arrived', false],
    ] as const)(
      'no button at %s with the flag %s (edge — D3)',
      async (status, announceArrival) => {
        Object.assign(mockStatus, { status, announceArrival });
        await render(<StatusScreen />);
        expect(button()).toBeNull();
      },
    );

    it('the result goes once the ride leaves arrived (edge)', async () => {
      Object.assign(mockStatus, { status: 'arrived', announceArrival: true });
      mockRequest.mockResolvedValue({ ok: true });
      const { rerender } = await render(<StatusScreen />);
      await userEvent.press(button()!);
      await screen.findByTestId('announce-sent');

      Object.assign(mockStatus, { status: 'in_progress' });
      await rerender(<StatusScreen />);

      expect(screen.queryByTestId('announce-sent')).toBeNull();
      expect(button()).toBeNull();
    });

    it.each([
      [
        new ApiError(429, 'too_many_requests', 12),
        'rider.error.too_many_requests',
      ],
      [new ApiError(409, 'ride_not_arrived'), 'rider.error.ride_not_arrived'],
      [new ApiError(0, 'offline'), 'rider.error.offline'],
    ] as const)('a refusal says why — %s (failure)', async (error, key) => {
      Object.assign(mockStatus, { status: 'arrived', announceArrival: true });
      mockRequest.mockRejectedValue(error);
      await render(<StatusScreen />);

      await userEvent.press(button()!);

      expect(await screen.findByTestId('announce-error')).toHaveTextContent(
        t(key),
      );
    });

    it('a second success, and a second 429, are each spoken again (edge — H3)', async () => {
      Object.assign(mockStatus, { status: 'arrived', announceArrival: true });
      /** Each press answers only when the test says, as a real round trip does. */
      let answer!: () => void;
      const next = (outcome: 'ok' | 'throttled') =>
        mockRequest.mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              answer = () =>
                outcome === 'ok'
                  ? resolve({ ok: true })
                  : reject(new ApiError(429, 'too_many_requests', 9));
            }),
        );
      const press = async (outcome: 'ok' | 'throttled') => {
        next(outcome);
        await userEvent.press(button()!);
        await act(async () => answer());
      };
      await render(<StatusScreen />);

      await press('ok');
      await press('ok');
      await press('throttled');
      await press('throttled');

      expect(spoken(t('rider.status.announce_sent'))).toBe(2);
      expect(spoken(t('rider.error.too_many_requests'))).toBe(2);
    });
  });

  describe('cancelling with a reason (#326)', () => {
    const open = () =>
      userEvent.press(
        screen.getByRole('button', { name: t('rider.status.cancel') }),
      );
    const choose = (code: 'rider_changed_plans') =>
      userEvent.press(
        screen.getByRole('button', { name: t(`reason.${code}`) }),
      );
    const confirm = () =>
      userEvent.press(
        screen.getByRole('button', { name: t('rider.cancel.confirm') }),
      );

    it('[Cancel ride] opens the reason sheet and sends nothing (expected)', async () => {
      await render(<StatusScreen />);

      await open();

      expect(screen.getByRole('header')).toHaveTextContent(
        t('rider.cancel.title'),
      );
      expect(mockRequest).not.toHaveBeenCalled();
    });

    it('sends the chosen reason and returns to booking (expected)', async () => {
      mockRequest.mockResolvedValue(undefined);
      await render(<StatusScreen />);

      await open();
      await choose('rider_changed_plans');
      await confirm();

      await waitFor(() => expect(replace).toHaveBeenCalledWith('/book'));
      // The ACTOR comes from the JWT role; the body carries only the reason.
      expect(mockRequest).toHaveBeenCalledWith(
        'POST',
        `/rides/${RIDE_ID}/cancel`,
        {
          body: { reasonCode: 'rider_changed_plans', reasonText: null },
        },
      );
    });

    it('stays on the sheet and says why when the cancel is refused (failure — offline, error)', async () => {
      mockRequest
        .mockRejectedValueOnce(new ApiError(0, 'offline'))
        .mockRejectedValueOnce(new ApiError(409, 'ride_not_cancellable'));
      await render(<StatusScreen />);

      await open();
      await choose('rider_changed_plans');
      await confirm();
      expect(await screen.findByTestId('cancel-error')).toHaveTextContent(
        t('rider.error.offline'),
      );

      // The chosen reason is kept, so a retry is one tap.
      await confirm();
      // An unmapped code renders `generic`, never the raw code.
      await waitFor(() =>
        expect(screen.getByTestId('cancel-error')).toHaveTextContent(
          t('rider.error.generic'),
        ),
      );
      expect(replace).not.toHaveBeenCalled();
    });

    it('[Back] returns focus to the status header and leaves no error behind (expected — a11y)', async () => {
      mockRequest.mockRejectedValue(new ApiError(0, 'offline'));
      await render(<StatusScreen />);
      expect(focusSpy).toHaveBeenCalledTimes(1);

      await open();
      await choose('rider_changed_plans');
      await confirm();
      await screen.findByTestId('cancel-error');
      expect(focusSpy).toHaveBeenCalledTimes(2);

      await userEvent.press(
        screen.getByRole('button', { name: t('rider.cancel.back') }),
      );

      expect(screen.getByRole('header')).toHaveTextContent(
        t('rider.status.title'),
      );
      expect(focusSpy).toHaveBeenCalledTimes(3);

      // Reopened, the sheet shows no refusal from the last time.
      await open();
      expect(screen.queryByTestId('cancel-error')).toBeNull();
    });

    it('hardware back does not leave while the cancel is being sent, so its refusal is shown (failure)', async () => {
      const listen = jest
        .spyOn(BackHandler, 'addEventListener')
        .mockReturnValue({ remove: jest.fn() });
      let refuse!: () => void;
      mockRequest.mockImplementation(
        () =>
          new Promise((_, reject) => {
            refuse = () => reject(new ApiError(0, 'offline'));
          }),
      );
      await render(<StatusScreen />);
      await open();
      await choose('rider_changed_plans');
      await confirm();

      const [, onBack] = listen.mock.calls.at(-1)!;
      await act(async () => {
        expect(onBack({} as Parameters<typeof onBack>[0])).toBe(true);
      });
      expect(screen.getByRole('header')).toHaveTextContent(
        t('rider.cancel.title'),
      );

      await act(async () => refuse());
      expect(screen.getByTestId('cancel-error')).toHaveTextContent(
        t('rider.error.offline'),
      );
      listen.mockRestore();
    });

    it('shows the status line, and speaks it only once it changes, while open (edge — a car arrives)', async () => {
      Object.assign(mockStatus, { status: 'accepted' });
      const { rerender } = await render(<StatusScreen />);
      await open();
      // Opening repeats nothing the rider has already heard.
      expect(announce).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('status-line')).toHaveTextContent(
        t('rider.status.matched'),
      );

      Object.assign(mockStatus, { status: 'arrived' });
      await rerender(<StatusScreen />);

      expect(screen.getByRole('header')).toHaveTextContent(
        t('rider.cancel.title'),
      );
      expect(screen.getByTestId('status-line')).toHaveTextContent(
        t('rider.status.arrived'),
      );
      expect(announce).toHaveBeenLastCalledWith(t('rider.status.arrived'));
      expect(announce).toHaveBeenCalledTimes(2);
    });

    it('speaks a status that returns to the one it opened on (edge — N1)', async () => {
      const { rerender } = await render(<StatusScreen />);
      await open();
      for (const status of ['accepted', 'requested']) {
        Object.assign(mockStatus, { status });
        await rerender(<StatusScreen />);
      }

      expect(announce.mock.calls).toEqual([
        [t('rider.status.searching')],
        [t('rider.status.matched')],
        [t('rider.status.searching')],
      ]);
    });

    it('shows and speaks a link lost while it is open (failure — N2, offline)', async () => {
      const { rerender } = await render(<StatusScreen />);
      await open();
      announce.mockClear();

      Object.assign(mockStatus, { connected: false, joined: false });
      await rerender(<StatusScreen />);

      expect(screen.getByText(t('rider.status.reconnecting'))).toBeTruthy();
      expect(announce.mock.calls).toEqual([[t('rider.status.reconnecting')]]);
    });

    it('opening it and going back repeats neither the status nor a link already down (edge — N2)', async () => {
      Object.assign(mockStatus, { connected: false, joined: false });
      await render(<StatusScreen />);
      announce.mockClear();

      await open();
      expect(screen.getByText(t('rider.status.reconnecting'))).toBeTruthy();
      await userEvent.press(
        screen.getByRole('button', { name: t('rider.cancel.back') }),
      );

      expect(screen.getByText(t('rider.status.reconnecting'))).toBeTruthy();
      expect(announce).not.toHaveBeenCalled();
    });

    it('closes when the ride ends while it is open (edge)', async () => {
      const { rerender } = await render(<StatusScreen />);
      await open();

      Object.assign(mockStatus, { status: 'cancelled_by_driver' });
      await rerender(<StatusScreen />);

      expect(screen.queryByText(t('rider.cancel.title'))).toBeNull();
      expect(
        screen.getByRole('button', { name: t('rider.status.book_again') }),
      ).toBeTruthy();
    });

    it('closes when the ride starts while it is open, and sends nothing (failure)', async () => {
      Object.assign(mockStatus, { status: 'arrived' });
      const { rerender } = await render(<StatusScreen />);
      await open();
      await choose('rider_changed_plans');
      expect(screen.getByText('Kāpēc atceļat braucienu?')).toBeTruthy();
      focusSpy.mockClear();
      announce.mockClear();

      Object.assign(mockStatus, { status: 'in_progress' });
      await rerender(<StatusScreen />);

      expect(screen.queryByText('Kāpēc atceļat braucienu?')).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Atcelt braucienu' }),
      ).toBeNull();
      expect(screen.getByRole('header')).toHaveTextContent('Jūsu brauciens');
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(announce.mock.calls).toEqual([['Brauciens ir sācies']]);
      expect(mockRequest).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['arrived', 'Auto ir klāt', 1],
    ['in_progress', 'Brauciens ir sācies', 0],
  ])(
    'opened at %s («%s»), it has %i cancel button(s) (expected)',
    async (status, text, count) => {
      Object.assign(mockStatus, { status });
      await render(<StatusScreen />);

      expect(screen.getByTestId('status-line')).toHaveTextContent(text);
      expect(
        screen.queryAllByRole('button', { name: 'Atcelt braucienu' }),
      ).toHaveLength(count);
    },
  );

  it.each([
    'cancelled_by_driver',
    'cancelled_by_dispatcher',
    'completed',
    'settled',
  ])(
    'offers a way out of a %s ride instead of a cancel that 409s (failure — M6)',
    async (status) => {
      Object.assign(mockStatus, { status });
      await render(<StatusScreen />);

      // `/book/status` is reached by `router.replace`, so there is no back
      // entry — the cancel button was the ONLY control, and on a finished ride
      // its only possible outcome is a 409.
      expect(
        screen.queryByRole('button', { name: t('rider.status.cancel') }),
      ).toBeNull();

      await userEvent.press(
        screen.getByRole('button', { name: t('rider.status.book_again') }),
      );
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/book'));
      expect(mockRequest).not.toHaveBeenCalled();
    },
  );

  it('says the driver cancelled and why, spoken once (expected — #326)', async () => {
    Object.assign(mockStatus, { status: 'accepted' });
    const { rerender } = await render(<StatusScreen />);
    announce.mockClear();

    Object.assign(mockStatus, {
      status: 'cancelled_by_driver',
      cancelReasonCode: 'driver_vehicle_problem',
    });
    await rerender(<StatusScreen />);

    const line = 'Šoferis atcēla braucienu. Iemesls: Problēma ar auto';
    expect(screen.getByTestId('status-line')).toHaveTextContent(line);
    expect(announce.mock.calls).toEqual([[line]]);
  });

  it.each([
    [
      'cancelled_by_system',
      'system_no_driver_found',
      'Brauciens ir atcelts. Iemesls: Šoferis netika atrasts',
    ],
    [
      'cancelled_by_dispatcher',
      'dispatcher_no_driver_available',
      'Brauciens ir atcelts. Iemesls: Nav pieejama šofera',
    ],
  ])(
    'says a %s ride was cancelled and why, spoken once (expected — #326)',
    async (status, cancelReasonCode, line) => {
      Object.assign(mockStatus, { status: 'requested' });
      const { rerender } = await render(<StatusScreen />);
      announce.mockClear();

      Object.assign(mockStatus, { status, cancelReasonCode });
      await rerender(<StatusScreen />);

      expect(screen.getByTestId('status-line')).toHaveTextContent(line);
      expect(announce.mock.calls).toEqual([[line]]);
    },
  );

  it.each(['cancelled_by_driver', 'cancelled_by_dispatcher'])(
    'a %s ride with no reason to show reads as cancelled (edge — #326)',
    async (status) => {
      Object.assign(mockStatus, { status });
      await render(<StatusScreen />);

      expect(screen.getByTestId('status-line')).toHaveTextContent(
        t('rider.status.cancelled'),
      );
    },
  );

  it('does not call a completed ride "a car has been found" (edge — M6)', async () => {
    Object.assign(mockStatus, { status: 'completed' });
    await render(<StatusScreen />);

    expect(screen.getByText(t('rider.status.completed'))).toBeTruthy();
    expect(screen.queryByText(t('rider.status.matched'))).toBeNull();
  });

  describe('rules and complaints (#326)', () => {
    const open = () =>
      userEvent.press(
        screen.getByRole('button', { name: t('rider.rules.title') }),
      );
    const headers = () =>
      screen.getAllByRole('header').map((h) => h.props.children as string);

    it('T17 shows every text and the address, and both ways back return focus and repeat nothing (expected — a11y)', async () => {
      const listen = jest
        .spyOn(BackHandler, 'addEventListener')
        .mockReturnValue({ remove: jest.fn() });
      Object.assign(mockStatus, { connected: false, joined: false });
      Object.assign(mockTripCard, { card: CARD });
      await render(<StatusScreen />);
      announce.mockClear();
      expect(focusSpy).toHaveBeenCalledTimes(1);

      await open();

      expect(headers()).toEqual([
        t('rider.rules.title'),
        t('rider.rules.passengers_title'),
        t('rider.rules.complaints_title'),
        t('rider.rules.disputes_title'),
      ]);
      for (const text of [
        t('rider.rules.luggage'),
        t('rider.rules.refusal'),
        t('rider.rules.liability'),
        t('rider.rules.complaints', { email: CARD.complaintsEmail }),
        t('rider.rules.disputes_ptac'),
        t('rider.rules.disputes_commission'),
      ]) {
        expect(screen.getByText(text)).toBeTruthy();
      }
      expect(screen.queryByTestId('trip-card')).toBeNull();
      expect(focusSpy).toHaveBeenCalledTimes(2);

      await userEvent.press(screen.getByTestId('rules-back'));
      expect(headers()).toEqual([t('rider.status.title')]);
      expect(focusSpy).toHaveBeenCalledTimes(3);

      await open();
      const [, onBack] = listen.mock.calls.at(-1)!;
      await act(async () => {
        expect(onBack({} as Parameters<typeof onBack>[0])).toBe(true);
      });
      expect(headers()).toEqual([t('rider.status.title')]);
      expect(focusSpy).toHaveBeenCalledTimes(5);
      // The status and the reconnecting line stayed mounted throughout.
      expect(announce).not.toHaveBeenCalled();
      listen.mockRestore();
    });

    it('T18 says the address has not loaded yet, beside the rest of the texts (failure)', async () => {
      await render(<StatusScreen />);
      await open();

      expect(
        screen.getByText(t('rider.rules.complaints_unavailable')),
      ).toBeTruthy();
      expect(screen.getByText(t('rider.rules.disputes_ptac'))).toBeTruthy();
    });

    it('T19 stays open when the ride is cancelled, and behind it the card is gone (edge)', async () => {
      Object.assign(mockStatus, { status: 'accepted' });
      Object.assign(mockTripCard, { card: CARD });
      const { rerender } = await render(<StatusScreen />);
      expect(screen.getByTestId('trip-card')).toBeTruthy();
      await open();

      Object.assign(mockStatus, { status: 'cancelled_by_driver' });
      await rerender(<StatusScreen />);
      expect(headers()[0]).toBe(t('rider.rules.title'));

      await userEvent.press(screen.getByTestId('rules-back'));
      expect(screen.queryByTestId('trip-card')).toBeNull();
      expect(
        screen.getAllByRole('button').map((b) => b.props.accessibilityLabel),
      ).toEqual([t('rider.rules.title'), t('rider.status.book_again')]);
    });
  });

  describe('several cars in one order (#22)', () => {
    const ORDER_ID = '9d8c7b6a-5f4e-4d3c-8b2a-190817263544';
    const IDS = [
      RIDE_ID,
      '3a2b4c5d-6e7f-4b8c-8d1e-2f3a4b5c6d7e',
      '4b3c5d6e-7f8a-4c9d-9e2f-3a4b5c6d7e8f',
    ] as const;
    type Car = Partial<Omit<OrderLeg, 'rideId'>>;
    /**
     * The order as `useRideStatus` returns it, with car `shown` (1-based) in
     * the route: the top-level fields are always that car's own leg.
     */
    const order = (shown: number, ...cars: Car[]) => {
      const legs = cars.map((car, i) => ({
        rideId: IDS[i]!,
        status: 'requested' as const,
        cancelReasonCode: null,
        pickupPin: null,
        ...car,
      }));
      const { rideId, ...state } = legs[shown - 1]!;
      (router.useLocalSearchParams as jest.Mock).mockReturnValue({
        rideId,
        orderId: ORDER_ID,
      });
      Object.assign(mockStatus, state, { legs });
    };
    const NO_DRIVER: Car = {
      status: 'cancelled_by_system',
      cancelReasonCode: 'system_no_driver_found',
    };
    const car = (number: number, status: string) =>
      t('rider.order.car', { number: String(number), status });
    const missing = (count: number) =>
      t('rider.order.missing', { count: String(count) });
    /** Sorted: which of two lines changed in one render speaks first is not a rule. */
    const spoken = () =>
      announce.mock.calls.map(([text]: [string]) => text).sort();
    const line = () => screen.getByTestId('status-line');
    const buttons = () =>
      screen
        .getAllByRole('button')
        .map((b) => b.props.accessibilityLabel as string);
    const press = (name: string) =>
      userEvent.press(screen.getByRole('button', { name }));
    const openCancel = (number: number) =>
      press(t('rider.order.cancel_car', { number: String(number) }));
    const sendCancel = async () => {
      await press(t('reason.rider_changed_plans'));
      await press(t('rider.cancel.confirm'));
    };
    const sheet = () => screen.queryByText(t('rider.cancel.title'));

    it('T13 lists every car, and a row shows its car, spoken with its number (expected)', async () => {
      const cars: Car[] = [{ status: 'accepted' }, {}, {}];
      order(1, ...cars);
      const { rerender } = await render(<StatusScreen />);

      expect(screen.getByRole('header')).toHaveTextContent(
        t('rider.order.title'),
      );
      expect(screen.getByTestId('order-line')).toHaveTextContent(
        'Auto skaits: 3. Pasūtījums tiek izpildīts.',
      );
      const rows = [1, 2, 3].map((n) => screen.getByTestId(`order-car-${n}`));
      expect(rows.map((r) => r.props.accessibilityLabel as string)).toEqual([
        car(1, t('rider.status.matched')),
        car(2, t('rider.status.searching')),
        car(3, t('rider.status.searching')),
      ]);
      expect(
        rows.map(
          (r) => (r.props.accessibilityState as { selected: boolean }).selected,
        ),
      ).toEqual([true, false, false]);
      announce.mockClear();

      await press(car(2, t('rider.status.searching')));
      expect((setParams as jest.Mock).mock.calls).toEqual([
        [{ rideId: IDS[1] }],
      ]);

      order(2, ...cars);
      await rerender(<StatusScreen />);
      expect(line()).toHaveTextContent(car(2, t('rider.status.searching')));
      order(1, ...cars);
      await rerender(<StatusScreen />);

      expect(announce.mock.calls).toEqual([
        [car(2, t('rider.status.searching'))],
        [car(1, t('rider.status.matched'))],
      ]);
    });

    it('T14 speaks two cars that change at once, each once and with its own PIN (expected)', async () => {
      order(
        1,
        { status: 'accepted', pickupPin: '0042' },
        { status: 'accepted', pickupPin: '1111' },
      );
      const { rerender } = await render(<StatusScreen />);
      announce.mockClear();

      order(
        1,
        { status: 'arriving', pickupPin: '0042' },
        { status: 'arrived', pickupPin: '1111' },
      );
      await rerender(<StatusScreen />);

      expect(spoken()).toEqual([
        'Auto 1: Šoferis ir ceļā',
        'Auto 2: Auto ir klāt. PIN: 1 1 1 1',
      ]);
      expect(screen.getByTestId('pickup-pin')).toHaveTextContent(
        'Auto 1: Jūsu PIN kods: 0 0 4 2',
      );
    });

    it('an offer for another car still reads as searching, and speaks nothing (edge)', async () => {
      order(1, { status: 'accepted' }, { status: 'requested' });
      const { rerender } = await render(<StatusScreen />);
      announce.mockClear();

      order(1, { status: 'accepted' }, { status: 'offered' });
      await rerender(<StatusScreen />);

      expect(screen.getByTestId('order-car-2').props.accessibilityLabel).toBe(
        'Auto 2: Meklējam auto…',
      );
      expect(announce).not.toHaveBeenCalled();
    });

    it.each([
      ['active', 'accepted'],
      ['pending', 'requested'],
    ] as const)(
      'T15 speaks a car that will not come as the missing count, in an order that is %s (failure)',
      async (orderStatus, second) => {
        order(1, {}, { status: second }, {});
        const { rerender } = await render(<StatusScreen />);
        announce.mockClear();

        order(1, {}, { status: second }, NO_DRIVER);
        await rerender(<StatusScreen />);

        expect(screen.getByTestId('order-line')).toHaveTextContent(
          t(`rider.order.${orderStatus}`, { count: '3' }),
        );
        // The whole list: the count is the only thing said about car 3.
        expect(spoken()).toEqual([missing(1)]);
        await press(t('rider.order.book_another'));
        expect((push as jest.Mock).mock.calls).toEqual([['/book']]);
        announce.mockClear();

        order(1, NO_DRIVER, { status: second }, NO_DRIVER);
        await rerender(<StatusScreen />);
        expect(spoken()).toEqual([
          'Auto 1: Brauciens ir atcelts. Iemesls: Šoferis netika atrasts',
          missing(2),
        ]);
      },
    );

    it('T15b speaks another car the dispatcher cancelled for no stated reason, and counts none missing (edge)', async () => {
      order(1, { status: 'accepted' }, { status: 'accepted' });
      const { rerender } = await render(<StatusScreen />);
      announce.mockClear();

      order(1, { status: 'accepted' }, { status: 'cancelled_by_dispatcher' });
      await rerender(<StatusScreen />);

      expect(spoken()).toEqual([car(2, t('rider.status.cancelled'))]);
      expect(screen.queryByTestId('cars-missing')).toBeNull();
    });

    it('T16 cancels only the car shown, and stays with the others (expected)', async () => {
      mockRequest.mockResolvedValue(undefined);
      order(2, { status: 'accepted' }, { status: 'accepted' }, {});
      await render(<StatusScreen />);

      await openCancel(2);
      expect(
        screen.getByText(t('rider.order.cancel_consequence', { number: '2' })),
      ).toBeTruthy();
      await sendCancel();

      await waitFor(() => expect(sheet()).toBeNull());
      expect(mockRequest.mock.calls).toEqual([
        [
          'POST',
          `/rides/${IDS[1]}/cancel`,
          { body: { reasonCode: 'rider_changed_plans', reasonText: null } },
        ],
      ]);
      expect(replace).not.toHaveBeenCalled();
    });

    it('T16b does not leave after a cancel sent before the order is read: there may be other cars (edge)', async () => {
      mockRequest.mockResolvedValue(undefined);
      Object.assign(mockStatus, { status: 'accepted', orderRead: false });
      await render(<StatusScreen />);

      await press(t('rider.status.cancel'));
      await sendCancel();

      await waitFor(() => expect(sheet()).toBeNull());
      expect(mockRequest).toHaveBeenCalledTimes(1);
      expect(replace).not.toHaveBeenCalled();
    });

    it('T17 closes the cancel sheet when another car is shown, and sends nothing (edge)', async () => {
      const cars: Car[] = [{ status: 'accepted' }, { status: 'accepted' }];
      order(1, ...cars);
      const { rerender } = await render(<StatusScreen />);
      await openCancel(1);
      expect(sheet()).toBeTruthy();

      order(2, ...cars);
      await rerender(<StatusScreen />);
      expect(sheet()).toBeNull();

      order(1, ...cars);
      await rerender(<StatusScreen />);
      expect(sheet()).toBeNull();
      expect(mockRequest).not.toHaveBeenCalled();
    });

    it("T17 a refusal of car 1's cancel does not show on car 2's sheet (failure)", async () => {
      let refuse!: () => void;
      mockRequest.mockImplementation(
        () =>
          new Promise((_, reject) => {
            refuse = () => reject(new ApiError(0, 'offline'));
          }),
      );
      const cars: Car[] = [{ status: 'accepted' }, { status: 'accepted' }];
      order(1, ...cars);
      const { rerender } = await render(<StatusScreen />);
      await openCancel(1);
      await sendCancel();

      order(2, ...cars);
      await rerender(<StatusScreen />);
      await openCancel(2);
      await act(async () => refuse());

      expect(
        screen.getByText(t('rider.order.cancel_consequence', { number: '2' })),
      ).toBeTruthy();
      expect(screen.queryByTestId('cancel-error')).toBeNull();
    });

    it('T17 another car that arrives while the cancel sheet is open is spoken once, and [Back] repeats nothing (edge — a11y)', async () => {
      order(1, { status: 'accepted' }, { status: 'accepted' });
      const { rerender } = await render(<StatusScreen />);
      await openCancel(1);
      announce.mockClear();

      order(1, { status: 'accepted' }, { status: 'arrived' });
      await rerender(<StatusScreen />);

      const arrived = car(2, t('rider.status.arrived'));
      expect(sheet()).toBeTruthy();
      expect(screen.queryByTestId('order-line')).toBeNull();
      expect(screen.queryByTestId('order-car-1')).toBeNull();
      expect(screen.queryByTestId('order-car-2')).toBeNull();
      expect(announce.mock.calls).toEqual([[arrived]]);

      await press(t('rider.cancel.back'));

      expect(screen.getByTestId('order-line')).toBeTruthy();
      expect(screen.getByTestId('order-car-1')).toBeTruthy();
      expect(screen.getByTestId('order-car-2').props.accessibilityLabel).toBe(
        arrived,
      );
      expect(announce.mock.calls).toEqual([[arrived]]);
    });

    it('T18 is silent behind another screen; back in front, it takes focus and repeats nothing (edge — a11y)', async () => {
      order(1, { status: 'accepted' }, { status: 'accepted' }, NO_DRIVER);
      const { rerender } = await render(<StatusScreen />);
      expect(spoken()).toEqual([car(1, t('rider.status.matched')), missing(1)]);
      expect(focusSpy).toHaveBeenCalledTimes(1);
      announce.mockClear();

      (router.useIsFocused as jest.Mock).mockReturnValue(false);
      await rerender(<StatusScreen />);
      order(1, { status: 'accepted' }, { status: 'arrived' }, NO_DRIVER);
      await rerender(<StatusScreen />);
      expect(screen.getByTestId('order-car-2').props.accessibilityLabel).toBe(
        car(2, t('rider.status.arrived')),
      );
      expect(announce).not.toHaveBeenCalled();
      expect(focusSpy).toHaveBeenCalledTimes(1);

      (router.useIsFocused as jest.Mock).mockReturnValue(true);
      await rerender(<StatusScreen />);
      expect(focusSpy).toHaveBeenCalledTimes(2);
      expect(announce).not.toHaveBeenCalled();
    });

    it('T18 a change to the car shown waits for the rider to come back; a link lost and regained meanwhile is never spoken (edge)', async () => {
      order(1, { status: 'accepted' }, { status: 'accepted' });
      const { rerender } = await render(<StatusScreen />);
      announce.mockClear();

      (router.useIsFocused as jest.Mock).mockReturnValue(false);
      order(1, { status: 'arriving' }, { status: 'accepted' });
      Object.assign(mockStatus, { connected: false, joined: false });
      await rerender(<StatusScreen />);
      expect(announce).not.toHaveBeenCalled();

      (router.useIsFocused as jest.Mock).mockReturnValue(true);
      Object.assign(mockStatus, { connected: true, joined: true });
      await rerender(<StatusScreen />);
      expect(announce.mock.calls).toEqual([
        [car(1, t('rider.status.arriving'))],
      ]);
    });

    it("the answer to car 1's call-out request is not shown for car 2 (edge — #259)", async () => {
      mockRequest.mockResolvedValue({ ok: true });
      const cars: Car[] = [{ status: 'arrived' }, { status: 'arrived' }];
      order(1, ...cars);
      Object.assign(mockStatus, { announceArrival: true });
      const { rerender } = await render(<StatusScreen />);
      await press(t('rider.status.request_announce'));
      await screen.findByTestId('announce-sent');

      order(2, ...cars);
      await rerender(<StatusScreen />);

      expect(screen.queryByTestId('announce-sent')).toBeNull();
    });

    it('T18b offers one new booking once every car has ended, and no cancel (edge)', async () => {
      order(1, { status: 'completed' }, NO_DRIVER, {
        status: 'cancelled_by_rider',
      });
      await render(<StatusScreen />);

      expect(screen.getByTestId('order-line')).toHaveTextContent(
        t('rider.order.completed', { count: '3' }),
      );
      expect(buttons()).toEqual([
        car(1, t('rider.status.completed')),
        'Auto 2: Brauciens ir atcelts. Iemesls: Šoferis netika atrasts',
        car(3, t('rider.status.cancelled')),
        t('rider.rules.title'),
        t('rider.status.book_again'),
      ]);
    });

    it('T18b offers neither for a cancelled car while another is still coming (edge)', async () => {
      order(1, { status: 'cancelled_by_rider' }, { status: 'accepted' });
      await render(<StatusScreen />);

      expect(buttons()).toEqual([
        car(1, t('rider.status.cancelled')),
        car(2, t('rider.status.matched')),
        t('rider.rules.title'),
      ]);
    });

    it('T18c an event before the first read waits for it, and is spoken once with its car (edge)', async () => {
      Object.assign(mockStatus, { status: 'accepted', orderRead: false });
      const { rerender } = await render(<StatusScreen />);
      expect(announce).not.toHaveBeenCalled();

      order(1, { status: 'accepted' }, {}, {});
      Object.assign(mockStatus, { orderRead: true });
      await rerender(<StatusScreen />);

      expect(announce.mock.calls).toEqual([['Auto 1: Auto ir atrasts']]);
    });
  });

  describe('sharing the trip (#17)', () => {
    const URL = 'https://sakta.lv/t/aaaaaaaaaaaaaaaa';
    let share: jest.SpyInstance;
    beforeEach(() => {
      share = jest
        .spyOn(Share, 'share')
        .mockResolvedValue({ action: Share.sharedAction });
    });
    afterEach(() => share.mockRestore());

    const shareButton = () => screen.queryByTestId('share-trip');

    it("shares the shown car's link in the rider's words, labelled and hinted (expected)", async () => {
      Object.assign(mockStatus, { status: 'accepted', trackingUrl: URL });
      await render(<StatusScreen />);

      const button = screen.getByRole('button', {
        name: t('rider.status.share'),
      });
      expect(button.props.accessibilityHint).toBe(t('rider.status.share_hint'));
      await userEvent.press(button);

      expect(share.mock.calls).toEqual([
        [{ message: t('rider.status.share_message', { link: URL }) }],
      ]);
      expect(share.mock.calls[0][0].message).toContain(URL);
    });

    it('offers no share for a ride with no link (edge — a legacy ride)', async () => {
      Object.assign(mockStatus, { status: 'accepted', trackingUrl: null });
      await render(<StatusScreen />);

      expect(shareButton()).toBeNull();
    });

    it.each([
      'completed',
      'settled',
      'cancelled_by_driver',
      'cancelled_by_rider',
    ])('offers no share once the ride is %s (edge)', async (status) => {
      Object.assign(mockStatus, { status, trackingUrl: URL });
      await render(<StatusScreen />);

      expect(shareButton()).toBeNull();
    });

    it('a failed or dismissed share leaves the screen as it was, with no banner (failure)', async () => {
      // Listened for directly: a dropped `.catch` surfaces only as an
      // unhandled rejection, which need not fail a test by itself.
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);
      share
        .mockRejectedValueOnce(new Error('share sheet failed'))
        .mockResolvedValueOnce({ action: Share.dismissedAction });
      Object.assign(mockStatus, { status: 'accepted', trackingUrl: URL });
      await render(<StatusScreen />);

      await userEvent.press(screen.getByTestId('share-trip'));
      await act(async () => {
        await new Promise<void>((resolve) => setImmediate(() => resolve()));
      });
      await userEvent.press(screen.getByTestId('share-trip'));
      await act(async () => {
        await new Promise<void>((resolve) => setImmediate(() => resolve()));
      });
      process.off('unhandledRejection', unhandled);

      expect(unhandled).not.toHaveBeenCalled();
      expect(share).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(t('rider.error.generic'))).toBeNull();
      expect(screen.queryByTestId('announce-error')).toBeNull();
      expect(screen.getByTestId('status-line')).toHaveTextContent(
        t('rider.status.matched'),
      );
      // Still usable: the next control does its job.
      await userEvent.press(screen.getByTestId('open-rules'));
      expect(screen.getAllByRole('header')[0]).toHaveTextContent(
        t('rider.rules.title'),
      );
    });

    it('is hidden while the cancel sheet or the rules are open, and back after (edge)', async () => {
      Object.assign(mockStatus, { status: 'accepted', trackingUrl: URL });
      await render(<StatusScreen />);
      expect(shareButton()).not.toBeNull();

      await userEvent.press(
        screen.getByRole('button', { name: t('rider.status.cancel') }),
      );
      expect(screen.getByRole('header')).toHaveTextContent(
        t('rider.cancel.title'),
      );
      expect(shareButton()).toBeNull();
      await userEvent.press(
        screen.getByRole('button', { name: t('rider.cancel.back') }),
      );
      expect(shareButton()).not.toBeNull();

      await userEvent.press(screen.getByTestId('open-rules'));
      expect(shareButton()).toBeNull();
      await userEvent.press(screen.getByTestId('rules-back'));
      expect(shareButton()).not.toBeNull();
      expect(share).not.toHaveBeenCalled();
    });
  });
});
