import { act, render, screen, within } from '@testing-library/react-native';
import {
  formatEur,
  formatMessage,
  RT,
  type AuthSession,
  type TrackingView,
  type TripCard,
} from '@taxi/shared';
import { AccessibilityInfo } from 'react-native';
import { StatusScreen } from './status-screen';

/**
 * The trip card on the real status screen, with both hooks real: only the
 * session's api and the socket are faked. `status-screen.test.tsx` fakes the
 * hooks instead, so a mistake between the two reads would not show there.
 */
const mockRequest = jest.fn();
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
/** One object, as the real provider's memoized value: see `use-ride-status.test.tsx`. */
const mockSessionContext = {
  state: { status: 'signedIn', session: mockSession },
  api: { request: mockRequest },
  signIn: jest.fn(),
  signOut: jest.fn(),
  onBeforeSignOut: jest.fn(() => jest.fn()),
};
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSessionContext,
}));

const mockHandlers = new Map<string, (arg: unknown) => void>();
const mockSocket = {
  on: jest.fn((event: string, fn: (arg: unknown) => void) => {
    mockHandlers.set(event, fn);
  }),
  connect: jest.fn(),
  disconnect: jest.fn(),
  removeAllListeners: jest.fn(),
};
jest.mock('./socket', () => ({ createRiderSocket: () => mockSocket }));
// The switch's `GET /rides` would take the answers queued for the ride reads.
jest.mock('./use-other-order', () => ({ useOtherOrder: () => null }));

const router = jest.requireMock<typeof import('expo-router')>('expo-router');

const RIDE_ID = '2f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const t = (
  key: Parameters<typeof formatMessage>[1],
  p?: Record<string, string>,
) => formatMessage('lv', key, p);

const A: NonNullable<TripCard['assigned']> = {
  driverId: '11111111-1111-4111-8111-111111111111',
  carrierName: 'Saktas SIA',
  carrierRegisterNumber: '40001234567',
  driverName: 'Jānis Bērziņš',
  driverPhotoUrl: null,
  driverRegisterNumber: 'TR-123456',
  plate: 'AB1234',
};
const B: typeof A = {
  ...A,
  driverId: '22222222-2222-4222-8222-222222222222',
  driverName: 'Anna Kalniņa',
  driverRegisterNumber: 'TR-654321',
  plate: 'CD5678',
};
const card = (assigned: TripCard['assigned']): TripCard => ({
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
  assigned,
});

const ride = (status: string, driverId: string | null = null) => ({
  id: RIDE_ID,
  status,
  driverId,
  pickupPin: null,
  cancelReasonCode: null,
  request: { options: { announceArrival: false } },
  legs: [],
});

const trackView: TrackingView = {
  state: 'arriving',
  card: {
    trip: null,
    rates: card(null).rates,
    complaintsEmail: 'sudzibas@example.invalid',
    // The same driver and plate as the card the ride opens with.
    assigned: {
      carrierName: A.carrierName,
      carrierRegisterNumber: A.carrierRegisterNumber,
      driverName: A.driverName,
      driverPhotoUrl: A.driverPhotoUrl,
      driverRegisterNumber: A.driverRegisterNumber,
      plate: A.plate,
    },
  },
  position: { lat: 56.95, lng: 24.11, at: '2026-12-31T10:15:00.000Z' },
  etaMinutes: 4,
  dispatchPhone: '+37126123456',
  updatedAt: '2026-12-31T10:15:05.000Z',
};

const emit = (status: string, previousStatus: string) =>
  mockHandlers.get(RT.rideStatus)!({
    rideId: RIDE_ID,
    orderId: '3f1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6e',
    status,
    previousStatus,
    reason: null,
    cancelReasonCode: null,
    at: '2026-09-02T00:00:01.000Z',
  });

/** A read the test answers when it chooses. */
function held<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('the trip card on the status screen (#326)', () => {
  let announce: jest.SpyInstance;
  let focusSpy: jest.SpyInstance;
  /** What the two reads answer; a test replaces either at any time. */
  let answerRide: () => Promise<unknown>;
  let answerCard: () => Promise<unknown>;
  let answerTrack: () => Promise<unknown>;
  const cardReads = () =>
    mockRequest.mock.calls.filter(([, path]) =>
      (path as string).endsWith('/trip-card'),
    ).length;

  beforeEach(() => {
    mockHandlers.clear();
    mockRequest.mockReset();
    mockRequest.mockImplementation((_method: string, path: string) =>
      path === `/rides/${RIDE_ID}/trip-card`
        ? answerCard()
        : path.startsWith('/track/')
          ? answerTrack()
          : answerRide(),
    );
    answerTrack = () => Promise.resolve(trackView);
    (router.useLocalSearchParams as jest.Mock).mockReturnValue({
      rideId: RIDE_ID,
    });
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
    focusSpy = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation();
  });
  afterEach(() => {
    jest.useRealTimers();
    announce.mockRestore();
    focusSpy.mockRestore();
  });

  /** Ride `accepted` with driver A, and the card to match. */
  const openWithA = async () => {
    answerRide = () => Promise.resolve(ride('accepted', A.driverId));
    answerCard = () => Promise.resolve(card(A));
    await render(<StatusScreen />);
    await screen.findByText(A.driverName!);
  };

  it('T9 shows every field as its own stop, codes spelled out, behind one summary (expected — a11y)', async () => {
    await openWithA();

    const box = screen.getByTestId('trip-card');
    const rates = t('rider.trip.rates_value', {
      base: formatEur(200),
      km: formatEur(80),
      minute: formatEur(15),
      minimum: formatEur(350),
    });
    expect(rates).toMatch(/Bez piemaksām/);
    const stops = within(box).getAllByLabelText(/^[^:]+: /);
    expect(stops.map((s) => s.props.accessibilityLabel as string)).toEqual([
      'Pārvadātājs: Saktas SIA',
      'Pārvadātāja reģistrācijas numurs: 4 0 0 0 1 2 3 4 5 6 7',
      'Šoferis: Jānis Bērziņš',
      'Numurs taksometru vadītāju reģistrā: T R - 1 2 3 4 5 6',
      'Auto numurs: A B 1 2 3 4',
      `Cena: ${formatEur(1240)}`,
      `Tarifs: ${rates}`,
      'Iekāpšanas vieta: Hanzas iela, Rīga',
      'Galamērķis: Teika, Rīga',
    ]);
    expect(stops.every((s) => s.props.accessible === true)).toBe(true);
    // Seen as stored, only heard spelled out.
    expect(within(box).getByText('AB1234')).toBeTruthy();

    expect(within(box).getByText('Brauciena dati')).toHaveProp(
      'accessibilityLabel',
      `Brauciena dati. Šoferis Jānis Bērziņš, auto numurs A B 1 2 3 4. Cena ${formatEur(1240)}`,
    );
    // An `accessible` parent would merge the nine stops into one.
    for (let node = box as typeof box | null; node; node = node.parent) {
      expect(node.props.accessible).not.toBe(true);
    }
    expect(
      screen.getAllByRole('button').map((b) => b.props.accessibilityLabel),
    ).toEqual([t('rider.rules.title'), t('rider.status.cancel')]);
  });

  it('T10 says the driver is not known yet, and says so for a missing value (edge)', async () => {
    answerRide = () => Promise.resolve(ride('requested'));
    answerCard = () => Promise.resolve(card(null));
    await render(<StatusScreen />);

    await screen.findByText('Šofera un auto dati vēl nav pieejami');
    expect(screen.getByLabelText(`Cena: ${formatEur(1240)}`)).toBeTruthy();
    expect(screen.getByLabelText(/^Tarifs: /)).toBeTruthy();
    expect(screen.queryByLabelText(/^Auto numurs: /)).toBeNull();

    answerRide = () => Promise.resolve(ride('accepted', A.driverId));
    answerCard = () => Promise.resolve(card({ ...A, carrierName: null }));
    await act(async () => mockHandlers.get('connect')!(undefined));

    expect(
      await screen.findByLabelText('Pārvadātājs: nav norādīts'),
    ).toBeTruthy();
  });

  it('T11 says it is loading, then that it failed, tries again after 1 s and 2 s, and recovers (failure)', async () => {
    jest.useFakeTimers();
    const first = held<never>();
    let refuse!: () => void;
    answerRide = () => first.promise;
    answerCard = () =>
      new Promise((_, reject) => {
        refuse = () => reject(new Error('offline'));
      });
    await render(<StatusScreen />);
    expect(screen.getByTestId('trip-card-loading')).toHaveTextContent(
      'Ielādē…',
    );
    expect(cardReads()).toBe(1);

    await act(async () => refuse());
    expect(screen.getByTestId('trip-card-failed')).toHaveTextContent(
      t('rider.trip.failed'),
    );
    expect(screen.queryByTestId('trip-card-loading')).toBeNull();

    await act(async () => jest.advanceTimersByTime(999));
    expect(cardReads()).toBe(1);
    await act(async () => jest.advanceTimersByTime(1));
    expect(cardReads()).toBe(2);
    await act(async () => refuse());

    answerCard = () => Promise.resolve(card(null));
    await act(async () => jest.advanceTimersByTime(1_999));
    expect(cardReads()).toBe(2);
    await act(async () => jest.advanceTimersByTime(1));
    expect(cardReads()).toBe(3);
    expect(screen.getByTestId('trip-card')).toBeTruthy();
    expect(screen.queryByTestId('trip-card-failed')).toBeNull();
  });

  it('T12 drops the first driver at once when a release and a new driver arrive together (edge — a car swap)', async () => {
    await openWithA();
    const next = held<TripCard>();
    answerCard = () => next.promise;

    // One `act`, so React renders once: no frame ever shows `requested`.
    await act(async () => {
      emit('requested', 'accepted');
      emit('accepted', 'requested');
    });

    expect(screen.queryByText(A.driverName!)).toBeNull();
    expect(screen.queryByText(A.plate!)).toBeNull();
    expect(screen.getByText(t('rider.trip.no_driver'))).toBeTruthy();

    await act(async () => next.resolve(card(B)));
    expect(screen.getByText(B.driverName!)).toBeTruthy();
    expect(screen.getByText(B.plate!)).toBeTruthy();
  });

  it('T13 keeps the card while offline, and drops its driver once the ride names another (failure — a swap missed offline)', async () => {
    answerRide = () => Promise.resolve(ride('requested'));
    answerCard = () => Promise.resolve(card(null));
    await render(<StatusScreen />);
    await screen.findByText(t('rider.trip.no_driver'));
    await act(async () => mockHandlers.get('connect')!(undefined));
    // Accepted by EVENT, which names no driver: only the card knows it is A.
    answerCard = () => Promise.resolve(card(A));
    await act(async () => emit('accepted', 'requested'));
    expect(screen.getByText(A.driverName!)).toBeTruthy();

    await act(async () => mockHandlers.get('disconnect')!(undefined));
    expect(screen.getByText(t('rider.status.reconnecting'))).toBeTruthy();
    expect(screen.getByText(A.driverName!)).toBeTruthy();

    const next = held<TripCard>();
    answerRide = () => Promise.resolve(ride('accepted', B.driverId));
    answerCard = () => next.promise;
    await act(async () => mockHandlers.get('connect')!(undefined));
    expect(screen.queryByText(A.driverName!)).toBeNull();
    expect(screen.queryByText(A.plate!)).toBeNull();

    await act(async () => next.resolve(card(B)));
    expect(screen.getByText(B.driverName!)).toBeTruthy();
  });

  it('T13b shows the new driver when an event beats the ride read that would name them (failure — a swap missed offline)', async () => {
    await openWithA();
    await act(async () => mockHandlers.get('disconnect')!(undefined));

    const late = held<unknown>();
    answerRide = () => late.promise;
    answerCard = () => Promise.resolve(card(B));
    await act(async () => mockHandlers.get('connect')!(undefined));
    await act(async () => emit('arriving', 'accepted'));
    // Older than the event, so the status hook drops it and still knows A.
    await act(async () => late.resolve(ride('accepted', B.driverId)));

    expect(screen.getByText(B.driverName!)).toBeTruthy();
    expect(screen.getByText(B.plate!)).toBeTruthy();
    expect(screen.queryByText(A.driverName!)).toBeNull();
  });

  it('T14 keeps the newer card when an older read answers last (edge)', async () => {
    const older = held<TripCard>();
    answerRide = () => Promise.resolve(ride('accepted', A.driverId));
    answerCard = () => older.promise;
    await render(<StatusScreen />);
    await screen.findByText(t('rider.status.matched'));

    answerCard = () => Promise.resolve(card(A));
    await act(async () => emit('arriving', 'accepted'));
    expect(screen.getByText(A.driverName!)).toBeTruthy();

    await act(async () => older.resolve(card(B)));
    expect(screen.getByText(A.driverName!)).toBeTruthy();
    expect(screen.queryByText(B.driverName!)).toBeNull();
  });

  it('T15 never speaks: only the status line does, through a failure and a recovery (expected — a11y)', async () => {
    jest.useFakeTimers();
    answerRide = () => Promise.resolve(ride('accepted', A.driverId));
    answerCard = () => Promise.reject(new Error('offline'));
    await render(<StatusScreen />);
    expect(screen.getByTestId('trip-card-failed')).toBeTruthy();

    answerCard = () => Promise.resolve(card(A));
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(screen.getByText(A.driverName!)).toBeTruthy();

    expect(announce.mock.calls).toEqual([['Auto ir atrasts']]);
  });

  it('T11b reads the ETA with the tracking token from the ride read (expected — #17)', async () => {
    const token = 'AAAAAAAAAAAAAAAA';
    answerRide = () =>
      Promise.resolve({
        ...ride('arriving', A.driverId),
        trackingToken: token,
      });
    answerCard = () => Promise.resolve(card(A));
    await render(<StatusScreen />);

    expect(await screen.findByTestId('live-eta')).toHaveTextContent(
      'Šoferis būs klāt pēc ~4 min',
    );
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      `/track/${token}`,
      expect.anything(),
    );
  });

  it('T20 keeps the card and its driver once the ride is completed (expected)', async () => {
    await openWithA();

    await act(async () => emit('completed', 'in_progress'));

    expect(screen.getByText(t('rider.status.completed'))).toBeTruthy();
    expect(screen.getByText(A.driverName!)).toBeTruthy();
  });
});
