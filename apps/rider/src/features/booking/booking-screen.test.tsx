import {
  act,
  fireEvent,
  render,
  screen,
  userEvent,
  waitFor,
  within,
} from '@testing-library/react-native';
import { formatMessage, MAX_ORDER_CARS } from '@taxi/shared';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { ApiError } from '@/features/auth';
import {
  SAVED_PLACE_LABEL_MAX,
  SavedPlacesProvider,
  clearSavedPlaces,
} from '@/features/places';
import { BookingScreen } from './booking-screen';
import { ANNOUNCE_ARRIVAL_KEY, PICKUP_PIN_KEY } from './pickup-pin-preference';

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

const router = jest.requireMock<typeof import('expo-router')>('expo-router');
const { push, replace } = router.useRouter();

const QUOTE = {
  model: 'upfront_fixed',
  currency: 'EUR',
  totalCents: 840,
  breakdown: {
    baseCents: 200,
    distanceCents: 540,
    timeCents: 100,
    discountCents: 0,
  },
};

const t = (
  key: Parameters<typeof formatMessage>[1],
  p?: Record<string, string | number>,
) => formatMessage('lv', key, p);

const renderScreen = () =>
  render(
    <SavedPlacesProvider>
      <BookingScreen />
    </SavedPlacesProvider>,
  );

/** The dropoff, as the search sheet hands it back — route params are strings. */
const dropoffParams = {
  field: 'dropoff',
  address: 'Lidosta RIX',
  lat: '56.9236',
  lng: '23.9711',
  placeId: 'place-1',
};

describe('BookingScreen', () => {
  let announce: jest.SpyInstance;
  /** Held and restored per TEST — see the note in `verify-screen.test.tsx`. */
  let focusSpy: jest.SpyInstance;
  beforeEach(async () => {
    await clearSavedPlaces();
    await AsyncStorage.removeItem(PICKUP_PIN_KEY);
    await AsyncStorage.removeItem(ANNOUNCE_ARRIVAL_KEY);
    mockRequest.mockReset();
    (push as jest.Mock).mockReset();
    (replace as jest.Mock).mockReset();
    (router.useLocalSearchParams as jest.Mock).mockReturnValue({});
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue(
      { status: 'granted' },
    );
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

  it('fills the pickup from GPS, quotes on the dropoff, and books (expected)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockResolvedValueOnce({ quote: QUOTE }).mockResolvedValueOnce({
      ride: { id: 'ride-1', orderId: 'order-1' },
      split: {},
    });

    await renderScreen();

    // Reverse-geocoded street line, not coordinates, and not a map pin.
    await screen.findByLabelText(/Brīvības iela 45/);
    await screen.findByTestId('quote-card');

    const bookButton = screen.getByRole('button', {
      name: t('rider.book.confirm'),
    });
    expect(bookButton).toBeEnabled();
    await userEvent.press(bookButton);

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith({
        pathname: '/book/status',
        params: { rideId: 'ride-1', orderId: 'order-1' },
      }),
    );
    expect(announce).toHaveBeenCalledWith(t('rider.a11y.ride_requested'));
    // The rider chose no number of cars, so the order is for one (#22).
    expect(mockRequest).toHaveBeenLastCalledWith(
      'POST',
      '/rides',
      expect.objectContaining({
        body: expect.objectContaining({ vehicleCount: 1 }),
      }),
    );
  });

  it("books three cars, showing and speaking the whole order's price (expected — #22)", async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    let answer!: (booked: unknown) => void;
    mockRequest
      .mockResolvedValueOnce({ quote: QUOTE })
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await renderScreen();
    await screen.findByTestId('quote-card');

    const cars = (count: number) =>
      screen.getByRole('radio', {
        name: t('rider.book.cars_option', { count }),
      });
    await userEvent.press(cars(3));

    // «Auto: 3, katrs €8.40»: the headline is the order, the line under it one
    // car, and the breakdown is that car's.
    expect(screen.getByTestId('quote-card').props.accessibilityLabel).toBe(
      `${t('rider.book.quote_total', { total: '€25.20' })}. ${t(
        'rider.book.quote_cars',
        { count: 3, price: '€8.40' },
      )} ${t('rider.book.quote_breakdown', {
        base: '€2.00',
        distance: '€5.40',
        time: '€1.00',
      })}.`,
    );
    expect(announce).toHaveBeenLastCalledWith(
      t('rider.a11y.quote_arrived', { total: '€25.20' }),
    );

    expect(screen.getAllByRole('radio')).toHaveLength(MAX_ORDER_CARS);
    for (let count = 1; count <= MAX_ORDER_CARS; count += 1) {
      const radio = cars(count);
      expect(radio.props.accessibilityState.checked).toBe(count === 3);
      expect(radio).toBeEnabled();
      expect(
        StyleSheet.flatten(radio.props.style).minHeight,
      ).toBeGreaterThanOrEqual(44);
    }

    await userEvent.press(
      screen.getByRole('button', { name: t('rider.book.confirm') }),
    );

    // Two calls in all: another number of cars does not ask for a new quote.
    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(mockRequest).toHaveBeenLastCalledWith(
      'POST',
      '/rides',
      expect.objectContaining({
        body: expect.objectContaining({ vehicleCount: 3 }),
      }),
    );
    // A change now would mint a new key under a booking already sent.
    for (let count = 1; count <= MAX_ORDER_CARS; count += 1) {
      expect(cars(count)).toBeDisabled();
    }

    await act(async () =>
      answer({ ride: { id: 'ride-1', orderId: 'order-1' }, split: {} }),
    );
  });

  it('offers a labelled pickup-PIN switch that toggles and is remembered (expected — #258)', async () => {
    await renderScreen();

    const toggle = await screen.findByRole('switch', {
      name: t('rider.book.pickup_pin'),
    });
    // The row IS the switch (PR #277 M2): the one pressable, 44 px target
    // (AC10) and the one screen-reader stop — the native Switch, the label and
    // the visible hint are not separate stops, so nothing is read twice.
    expect(toggle.props.testID).toBe('pickup-pin-row');
    // Two switch rows since #259 — the PIN and the arrival announce — and no
    // third stop from either row's native Switch.
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    // The visible hint stays on screen but out of the accessibility tree.
    expect(
      screen.getByText(t('rider.book.pickup_pin_hint'), {
        includeHiddenElements: true,
      }),
    ).toBeTruthy();
    expect(screen.queryByText(t('rider.book.pickup_pin_hint'))).toBeNull();
    expect(toggle.props.accessibilityHint).toBe(
      t('rider.book.pickup_pin_hint'),
    );
    expect(
      StyleSheet.flatten(toggle.props.style).minHeight,
    ).toBeGreaterThanOrEqual(44);
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();

    // Tapping the label's row toggles it, not only the 31 pt native switch.
    await fireEvent.press(toggle);

    expect(
      screen.getByRole('switch', { name: t('rider.book.pickup_pin') }),
    ).toBeChecked();
    expect(await AsyncStorage.getItem(PICKUP_PIN_KEY)).toBe('1');
  });

  it('offers the arrival-announce switch as one stop, and books with it on (expected — #259)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockResolvedValueOnce({ quote: QUOTE }).mockResolvedValueOnce({
      ride: { id: 'ride-1', orderId: 'order-1' },
      split: {},
    });
    await renderScreen();

    const toggle = await screen.findByRole('switch', {
      name: t('rider.book.announce_arrival'),
    });
    expect(toggle.props.testID).toBe('announce-arrival-row');
    expect(toggle.props.accessibilityHint).toBe(
      t('rider.book.announce_arrival_hint'),
    );
    expect(
      StyleSheet.flatten(toggle.props.style).minHeight,
    ).toBeGreaterThanOrEqual(44);
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();

    await fireEvent.press(toggle);

    expect(
      screen.getByRole('switch', { name: t('rider.book.announce_arrival') }),
    ).toBeChecked();
    expect(await AsyncStorage.getItem(ANNOUNCE_ARRIVAL_KEY)).toBe('1');
    await screen.findByTestId('quote-card');
    await userEvent.press(
      screen.getByRole('button', { name: t('rider.book.confirm') }),
    );
    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith(
        'POST',
        '/rides',
        expect.objectContaining({
          body: expect.objectContaining({
            options: { pickupPin: false, announceArrival: true },
          }),
        }),
      ),
    );
  });

  it('keeps Book disabled until the stored announce choice has loaded too (edge — #259)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockResolvedValueOnce({ quote: QUOTE });
    let resolve!: (v: string | null) => void;
    const getItem = AsyncStorage.getItem as jest.Mock;
    const stored = getItem.getMockImplementation()!;
    getItem.mockImplementation((key: string) =>
      key === ANNOUNCE_ARRIVAL_KEY
        ? new Promise<string | null>((r) => (resolve = r))
        : stored(key),
    );

    await renderScreen();
    await screen.findByTestId('quote-card');

    const bookButton = () =>
      screen.getByRole('button', { name: t('rider.book.confirm') });
    expect(bookButton()).toBeDisabled();

    await act(async () => resolve('1'));
    expect(bookButton()).toBeEnabled();
    getItem.mockImplementation(stored);
  });

  it('keeps Book disabled until the stored PIN choice has loaded (edge — E2)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockResolvedValueOnce({ quote: QUOTE });
    let resolve!: (v: string | null) => void;
    const getItem = AsyncStorage.getItem as jest.Mock;
    const stored = getItem.getMockImplementation()!;
    getItem.mockImplementation((key: string) =>
      key === PICKUP_PIN_KEY
        ? new Promise<string | null>((r) => (resolve = r))
        : stored(key),
    );

    await renderScreen();
    await screen.findByTestId('quote-card');

    // A live quote, so only the unread preference holds Book back: an
    // opted-in rider tapping now would book an unprotected ride.
    const bookButton = () =>
      screen.getByRole('button', { name: t('rider.book.confirm') });
    expect(bookButton()).toBeDisabled();

    await act(async () => resolve('1'));
    expect(bookButton()).toBeEnabled();
    getItem.mockImplementation(stored);
  });

  it('completes with location permission REFUSED — pickup is typed instead (edge — E11, D7)', async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue(
      { status: 'denied' },
    );
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockResolvedValue({ quote: QUOTE });

    await renderScreen();

    // No blocking error: the pickup row prompts for an address and is tappable.
    const pickup = await screen.findByTestId('pickup-row');
    expect(pickup).toBeTruthy();

    // Its own empty copy, not the dropoff's — see the both-rows-empty case
    // below for why that matters.
    expect(screen.getByText(t('rider.book.pickup_empty'))).toBeTruthy();
    await userEvent.press(pickup);
    expect(push).toHaveBeenCalledWith({
      pathname: '/book/address',
      params: { field: 'pickup' },
    });
    // And with no pickup there is nothing to quote yet.
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('keeps Book disabled until there is a live quote (edge)', async () => {
    await renderScreen();
    await screen.findByLabelText(/Brīvības iela 45/);

    // A pickup alone is not a corridor, so no quote and nothing to agree to.
    expect(
      screen.getByRole('button', { name: t('rider.book.confirm') }),
    ).toBeDisabled();
    expect(screen.queryByTestId('quote-card')).toBeNull();
  });

  it('shows the failure and refuses to book when the quote fails (failure — E2)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockRejectedValue(new Error('maps down'));

    await renderScreen();

    await screen.findByText(t('rider.error.generic'));
    // The Banner is the failure's only speaker: `useQuote` does not announce it.
    expect(announce).toHaveBeenCalledWith(t('rider.error.generic'));
    expect(
      screen.getByRole('button', { name: t('rider.book.confirm') }),
    ).toBeDisabled();
  });

  it('names the CAUSE, so offline does not read as a generic failure (failure — E6, the /book Offline state)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockRejectedValue(new ApiError(0, 'offline'));

    await renderScreen();

    // Rendering the announce string here would collapse a 429, a maps outage
    // and a dead network into one sentence — and make this state unreachable.
    await screen.findByText(t('rider.error.offline'));
    expect(screen.queryByText(t('rider.error.generic'))).toBeNull();
  });

  it('gives the two empty rows different copy when BOTH are empty (edge — M7)', async () => {
    // Location refused and no destination yet: the E11 path, one step earlier.
    // This is the only state in which the two empty rows are on screen
    // together, and the one the shared `rider.book.where_to` broke — a screen
    // reader read «Kurp?» twice, told apart only by a trailing role word.
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue(
      { status: 'denied' },
    );
    (router.useLocalSearchParams as jest.Mock).mockReturnValue({});

    await renderScreen();

    const pickup = await screen.findByTestId('pickup-row');
    const dropoff = screen.getByTestId('dropoff-row');
    expect(within(pickup).getByText(t('rider.book.pickup_empty'))).toBeTruthy();
    expect(within(dropoff).getByText(t('rider.book.where_to'))).toBeTruthy();
    expect(t('rider.book.pickup_empty')).not.toBe(t('rider.book.where_to'));
  });

  it('lets a LATE GPS fix land on a pickup the rider chose, and ignores it (failure — H2)', async () => {
    // Held open, so the fix arrives after the rider has already chosen — the
    // real window, which is unbounded in the app: `/book` is PUSHED OVER rather
    // than unmounted while the search sheet is up, so the mount effect's
    // `cancelled` flag never fires.
    let arrive: (fix: unknown) => void = () => undefined;
    (Location.getCurrentPositionAsync as jest.Mock).mockReturnValueOnce(
      new Promise((resolve) => {
        arrive = resolve;
      }),
    );
    (router.useLocalSearchParams as jest.Mock).mockReturnValue({
      field: 'pickup',
      address: 'Stacijas laukums 1',
      lat: '56.9469',
      lng: '24.1206',
    });

    await renderScreen();
    await screen.findByText('Stacijas laukums 1');

    await act(async () => {
      arrive({ coords: { latitude: 56.9496, longitude: 24.1052 } });
    });

    // The device's position must not silently replace an address the rider
    // typed — which would also discard the quote, mint a new key and re-quote
    // a corridor they never chose.
    await waitFor(() =>
      expect(screen.queryByText(/Brīvības iela 45/)).toBeNull(),
    );
    expect(screen.getByText('Stacijas laukums 1')).toBeTruthy();
  });

  it('offers a way OUT of a failed quote, on the same key (failure — H1)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest
      .mockRejectedValueOnce(new ApiError(0, 'offline'))
      .mockResolvedValueOnce({ quote: QUOTE });

    await renderScreen();
    await screen.findByText(t('rider.error.offline'));

    // Re-picking the SAME address cannot rescue this: the route params are
    // byte-identical, so the effect never re-runs and nothing is dispatched.
    // The banner's own action is the only escape that does not require
    // choosing a different destination or killing the app.
    await userEvent.press(
      screen.getByRole('button', { name: t('rider.book.retry') }),
    );

    await screen.findByTestId('quote-card');
    expect(
      screen.getByRole('button', { name: t('rider.book.confirm') }),
    ).toBeEnabled();
  });

  it('caps the saved-place label at the schema length (edge)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockResolvedValue({ quote: QUOTE });

    await renderScreen();
    await screen.findByTestId('quote-card');

    // `savedPlaceSchema` parses INSIDE the write queue, so an over-length
    // label is a REJECTED WRITE rather than a validation message — and a
    // rejected write is what the queue's `catch` now has to absorb. Capping
    // the field is what keeps that path unreachable from the UI at all.
    expect(
      screen.getByLabelText(t('rider.book.save_prompt')).props.maxLength,
    ).toBe(SAVED_PLACE_LABEL_MAX);
  });

  it('names a throttle as a throttle (failure — E4)', async () => {
    (router.useLocalSearchParams as jest.Mock).mockReturnValue(dropoffParams);
    mockRequest.mockRejectedValue(new ApiError(429, 'too_many_requests', 30));

    await renderScreen();

    await screen.findByText(t('rider.error.too_many_requests'));
  });

  it('opens the ride history (expected — #17)', async () => {
    await renderScreen();
    await screen.findByLabelText(/Brīvības iela 45/);

    await userEvent.press(
      screen.getByRole('button', { name: 'Braucienu vēsture' }),
    );
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('/trips');
  });

  it('has one header, moves focus to it, and offers no map anywhere (a11y — properties 1 and 9)', async () => {
    await renderScreen();

    expect(screen.getAllByRole('header')).toHaveLength(1);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    // There is no pin to drag and no map to read — the whole point.
    expect(screen.queryByLabelText(/karte|map/i)).toBeNull();
  });
});
