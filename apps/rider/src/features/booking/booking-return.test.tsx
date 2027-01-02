import { formatMessage, type AddressPoint } from '@taxi/shared';
import { router, Stack } from 'expo-router';
import {
  act,
  fireEvent,
  renderRouter,
  screen,
  within,
} from 'expo-router/testing-library';
import { AccessibilityInfo } from 'react-native';
import { ApiError } from '@/features/auth';
import {
  SavedPlacesProvider,
  SearchSheet,
  clearSavedPlaces,
  saveSavedPlace,
  toSavedPlace,
} from '@/features/places';
import { BookingScreen } from './booking-screen';

/**
 * `/book` when the search sheet hands an address back to it (#22). On the REAL
 * router: what the rider keeps depends on which `/book` is in front afterwards.
 * `jest.setup.ts` fakes `expo-router` for everyone else.
 */
jest.mock('expo-router', () => jest.requireActual('expo-router'));

const mockRequest = jest.fn();
// One object, as the real session is: a fresh `api` re-fires the search effect.
const mockSessionContext = {
  state: { status: 'signedOut', session: null },
  api: { request: mockRequest },
};
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSessionContext,
}));

const t = (
  key: Parameters<typeof formatMessage>[1],
  p?: Record<string, string | number>,
) => formatMessage('lv', key, p);

/** What the search finds, by place id. Neither is the faked GPS address. */
const POINTS: Record<string, AddressPoint> = {
  Lidosta: {
    address: 'Lidosta RIX',
    location: { lat: 56.9236, lng: 23.9711 },
  },
  Stacija: {
    address: 'Stacijas laukums 1',
    location: { lat: 56.9469, lng: 24.1206 },
  },
};
const SAVED: AddressPoint = {
  address: 'Skolas iela 2',
  location: { lat: 56.957, lng: 24.1175 },
};

/** One car costs €9.00 from the station and €8.40 from anywhere else. */
const answer = (path: string, body?: { pickup: AddressPoint }) => {
  if (path === '/rides/quote') {
    const fromStation = body?.pickup.address === POINTS.Stacija!.address;
    return {
      quote: {
        model: 'upfront_fixed',
        currency: 'EUR',
        totalCents: fromStation ? 900 : 840,
        breakdown: {
          baseCents: 200,
          distanceCents: fromStation ? 600 : 540,
          timeCents: 100,
          discountCents: 0,
        },
      },
    };
  }
  const url = new URL(path, 'http://x');
  const query = url.searchParams.get('q');
  return query === null
    ? POINTS[url.pathname.split('/')[3]!]
    : [{ placeId: query, primaryText: query, secondaryText: '' }];
};

const open = (initialUrl: string) =>
  renderRouter(
    {
      _layout: () => (
        <SavedPlacesProvider>
          <Stack />
        </SavedPlacesProvider>
      ),
      'book/index': BookingScreen,
      'book/address': SearchSheet,
      'book/status': () => null,
    },
    { initialUrl },
  );

const DROPOFF = ['dropoff-row', 'Lidosta'] as const;
const PICKUP = ['pickup-row', 'Stacija'] as const;

const shown = (row: 'pickup-row' | 'dropoff-row', address: string) =>
  expect(within(screen.getByTestId(row)).getByText(address)).toBeTruthy();

describe('coming back to /book from the search sheet (#22)', () => {
  let announce: jest.SpyInstance;
  beforeEach(async () => {
    await clearSavedPlaces();
    mockRequest.mockImplementation(
      async (
        _method: string,
        path: string,
        options: { body?: { pickup: AddressPoint } },
      ) => answer(path, options.body),
    );
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
  });
  afterEach(() => {
    announce.mockRestore();
  });

  /** Opens the sheet from `row`, types `query` and taps what it finds. */
  async function search(row: 'pickup-row' | 'dropoff-row', query: string) {
    await fireEvent.press(screen.getByTestId(row));
    await fireEvent.changeText(
      screen.getByLabelText(t('rider.address.search_label')),
      query,
    );
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await fireEvent.press(screen.getByRole('button', { name: query }));
  }

  it.each([
    {
      from: 'opened first (expected)',
      url: '/book',
      push: [],
      order: [DROPOFF, PICKUP],
      behind: [],
    },
    {
      from: 'opened over a ride under way (edge)',
      url: '/book/status?rideId=r-1&orderId=o-7',
      push: ['/book'] as const,
      order: [PICKUP, DROPOFF],
      behind: ['/book/status'],
    },
  ])(
    'keeps three cars through both addresses on a /book $from',
    async ({ url, push, order, behind }) => {
      const app = open(url);
      await app;
      for (const path of push) await act(async () => router.push(path));
      await fireEvent.press(screen.getByTestId('cars-3'));

      for (const [row, query] of order) await search(row, query);

      expect(screen.getByTestId('cars-3')).toBeChecked();
      shown('dropoff-row', 'Lidosta RIX');
      shown('pickup-row', 'Stacijas laukums 1');
      // 3 × €9.00, the price from the station.
      expect(
        within(screen.getByTestId('quote-card')).getByText('€27.00'),
      ).toBeTruthy();
      expect(announce).toHaveBeenLastCalledWith(
        t('rider.a11y.quote_arrived', { total: '€27.00' }),
      );

      const under: string[] = [];
      while (router.canGoBack()) {
        await act(async () => router.back());
        under.push(app.getPathname());
      }
      expect(under).toEqual(behind);
    },
  );

  it('the address searched before a saved place was tapped can be searched again (edge)', async () => {
    await saveSavedPlace(
      toSavedPlace(
        '00000000-0000-4000-8000-0000000000aa',
        'Darbs',
        SAVED,
        null,
      ),
      [],
    );
    await open('/book');

    await search('dropoff-row', 'Lidosta');
    await fireEvent.press(
      screen.getByRole('button', { name: `Darbs, ${SAVED.address}` }),
    );
    shown('dropoff-row', SAVED.address);
    await search('dropoff-row', 'Lidosta');

    shown('dropoff-row', 'Lidosta RIX');
  });

  /** `/book` to the airport, with a booking that has just failed offline. */
  async function failToBook() {
    mockRequest.mockImplementation(
      async (
        _method: string,
        path: string,
        options: { body?: { pickup: AddressPoint } },
      ) => {
        if (path === '/rides') throw new ApiError(0, 'offline');
        return answer(path, options.body);
      },
    );
    await open('/book');
    await search('dropoff-row', 'Lidosta');
    await fireEvent.press(
      screen.getByRole('button', { name: t('rider.book.confirm') }),
    );
    expect(screen.getByText(t('rider.error.offline'))).toBeTruthy();
  }

  it.each(['pickup-row', 'dropoff-row'] as const)(
    'a failed booking is no longer reported once another address is picked from %s (expected — #16)',
    async (row) => {
      await failToBook();

      await search(row, 'Stacija');

      shown(row, 'Stacijas laukums 1');
      expect(screen.queryByText(t('rider.error.offline'))).toBeNull();
    },
  );

  it('a failed booking is still reported when the sheet is closed without a pick (edge — #16)', async () => {
    await failToBook();

    await fireEvent.press(screen.getByTestId('dropoff-row'));
    expect(screen.getByLabelText(t('rider.address.search_label'))).toBeTruthy();
    await act(async () => router.back());

    shown('dropoff-row', 'Lidosta RIX');
    expect(screen.getByText(t('rider.error.offline'))).toBeTruthy();
  });
});
