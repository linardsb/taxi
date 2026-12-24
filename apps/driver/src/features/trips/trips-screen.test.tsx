import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  colors,
  formatMessage,
  tripPageSchema,
  type Trip,
  type TripPage,
} from '@taxi/shared';
import { getLocales } from 'expo-localization';
import { useRouter } from 'expo-router';
import Storage from 'expo-sqlite/kv-store';
import { StyleSheet } from 'react-native';
import { ApiError } from '@/features/auth';
import { TripsScreen } from './trips-screen';

const DRIVER_A = 'd0000000-0000-4000-8000-00000000000a';
const DRIVER_B = 'd0000000-0000-4000-8000-00000000000b';
const KEY = 'sakta.driver.trips';

let mockDriver: string | null = DRIVER_A;
const mockRequest = jest.fn();
// One object for every render: the screen's effect depends on it.
const mockApi = { request: mockRequest };
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => ({
    state:
      mockDriver === null
        ? { status: 'signedOut', session: null }
        : {
            status: 'signedIn',
            session: { accessToken: 'token', user: { id: mockDriver } },
          },
    api: mockApi,
  }),
}));

const t = (
  key: Parameters<typeof formatMessage>[1],
  params?: Record<string, string | number>,
) => formatMessage('lv', key, params);

const id = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
/** Not the id of any row: only the api knows where the next page starts. */
const CURSOR = '20000000-0000-4000-8000-000000000000';

const trip = (n: number, over: Partial<Trip> = {}): Trip => ({
  id: id(n),
  day: '2026-12-23',
  time: `1${9 - n}:05`,
  status: 'provided',
  reasonCode: null,
  pickupArea: 'Centrs',
  fareCents: 1240,
  ...over,
});
const page = (trips: Trip[], nextBefore: string | null = null): TripPage =>
  tripPageSchema.parse({ trips, nextBefore });

const phoneSpeaks = (languageCode: string) =>
  (getLocales as jest.Mock).mockReturnValue([{ languageCode }]);
const offline = () => new ApiError(0, 'offline');
const OFFLINE_NOTICE = t('driver.trips.offline');

/** The rows' accessible names, top to bottom: a row is a button with a date. */
const rowNames = () =>
  screen
    .queryAllByRole('button', { name: /\d{2}\.\d{2}\.\d{4}/ })
    .map((row) => row.props.accessibilityLabel as string);
const row = (n: number) => screen.getByTestId(`trip-${id(n)}`);
const button = (key: Parameters<typeof t>[0]) =>
  screen.getByRole('button', { name: t(key) });
const noButton = (key: Parameters<typeof t>[0]) =>
  expect(screen.queryByRole('button', { name: t(key) })).toBeNull();
const expectDanger = (text: string) =>
  expect(
    StyleSheet.flatten(screen.getByText(text).parent?.props.style).borderColor,
  ).toBe(colors.danger);

/** Leaves a page on the phone the way a driver does: by having seen it. */
async function seenOnline(saved: TripPage) {
  mockRequest.mockResolvedValueOnce(saved);
  const view = await render(<TripsScreen />);
  const names = rowNames();
  expect(names).toHaveLength(saved.trips.length);
  return { view, names };
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockRequest.mockReset();
  mockDriver = DRIVER_A;
  phoneSpeaks('lv');
  // The faked store outlives a test.
  await Storage.setItemAsync(KEY, '{}');
  jest.mocked(Storage.setItemAsync).mockClear();
});

describe('TripsScreen (#322)', () => {
  it('T15 lists the trips in the order served, and a press opens that trip (expected)', async () => {
    mockRequest.mockResolvedValueOnce(page([trip(1), trip(2)]));
    await render(<TripsScreen />);

    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(mockRequest).toHaveBeenCalledWith('GET', '/drivers/me/trips', {
      schema: tripPageSchema,
    });
    const names = rowNames();
    expect(names).toHaveLength(2);
    expect(names[0]).toContain('23.12.2026 18:05');
    expect(names[1]).toContain('23.12.2026 17:05');

    await fireEvent.press(row(2));
    expect(useRouter().push).toHaveBeenCalledTimes(1);
    expect(useRouter().push).toHaveBeenCalledWith(`/trips/${id(2)}`);
  });

  it('T16 in Russian: the reason, and a refused fare called quoted (expected)', async () => {
    phoneSpeaks('ru');
    mockRequest.mockResolvedValueOnce(
      page([
        trip(1, { status: 'refused', reasonCode: 'decline_too_far' }),
        trip(2),
        trip(3, { status: 'refused', reasonCode: null }),
      ]),
    );
    await render(<TripsScreen />);

    const refused = within(row(1));
    const reason = formatMessage('ru', 'reason.decline_too_far');
    expect(refused.getByText(new RegExp(reason))).toBeTruthy();
    expect(refused.getByText('Предложенная стоимость: €12.40')).toBeTruthy();

    const provided = within(row(2));
    expect(provided.getByText('Стоимость поездки: €12.40')).toBeTruthy();
    expect(provided.queryByText(/Предложенная/)).toBeNull();

    expect(within(row(3)).getByText('Отказ')).toBeTruthy();
    expect(within(row(3)).queryByText(/Причина/)).toBeNull();
    expect(row(3).props.accessibilityLabel).not.toMatch(/Причина|null/);
  });

  it('T17 a named spinner until the answer, then the empty text (edge)', async () => {
    let answer!: (value: TripPage) => void;
    mockRequest.mockReturnValueOnce(
      new Promise<TripPage>((resolve) => (answer = resolve)),
    );
    await render(<TripsScreen />);
    const spinner = { name: t('driver.trips.loading') };
    expect(screen.getByRole('progressbar', spinner)).toBeTruthy();
    expect(screen.queryByText(t('driver.trips.empty'))).toBeNull();

    await act(async () => answer(page([])));
    expect(screen.queryByRole('progressbar', spinner)).toBeNull();
    expect(screen.getByText(t('driver.trips.empty'))).toBeTruthy();
    noButton('driver.trips.more');
  });

  it('T18 offline shows the saved page and says so, until a retry gets through (edge)', async () => {
    const saved = page([trip(1), trip(2)], CURSOR);
    const { view, names } = await seenOnline(saved);
    expect(button('driver.trips.more')).toBeTruthy();
    expect(screen.queryByText(OFFLINE_NOTICE)).toBeNull();
    await view.unmount();

    mockRequest.mockRejectedValueOnce(offline());
    await render(<TripsScreen />);
    expect(rowNames()).toEqual(names);
    expect(screen.getByText(OFFLINE_NOTICE)).toBeTruthy();
    noButton('driver.trips.more');

    mockRequest.mockResolvedValueOnce(saved);
    await fireEvent.press(button('driver.action.retry'));
    expect(rowNames()).toEqual(names);
    expect(screen.queryByText(OFFLINE_NOTICE)).toBeNull();
  });

  it('T20 a phone that cannot store the page still lists it (failure)', async () => {
    jest
      .mocked(Storage.setItemAsync)
      .mockRejectedValueOnce(new Error('disk full'));
    await seenOnline(page([trip(1)]));
    expect(Storage.setItemAsync).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t('driver.error.generic'))).toBeNull();
  });

  it('T20 an unreadable saved page is no saved page (failure)', async () => {
    await Storage.setItemAsync(KEY, 'not json');
    mockRequest.mockRejectedValueOnce(offline());
    await render(<TripsScreen />);
    expect(screen.getByText(t('driver.error.offline'))).toBeTruthy();
    expect(rowNames()).toEqual([]);
  });

  it('T21 offline with nothing saved is an error with a retry that works (failure)', async () => {
    jest.mocked(Storage.getItemAsync).mockResolvedValueOnce(null);
    mockRequest.mockRejectedValueOnce(offline());
    await render(<TripsScreen />);
    expectDanger(t('driver.error.offline'));
    expect(screen.queryByText(OFFLINE_NOTICE)).toBeNull();
    expect(screen.queryByText(t('driver.trips.empty'))).toBeNull();

    mockRequest.mockResolvedValueOnce(page([trip(1)]));
    await fireEvent.press(button('driver.action.retry'));
    expect(rowNames()).toHaveLength(1);
    expect(screen.queryByText(t('driver.error.offline'))).toBeNull();
  });

  it('T21 a server that answers with a failure never falls back to the saved page (failure)', async () => {
    const { view } = await seenOnline(page([trip(1)]));
    await view.unmount();

    mockRequest.mockRejectedValueOnce(new ApiError(500, 'generic'));
    await render(<TripsScreen />);
    expectDanger(t('driver.error.generic'));
    expect(rowNames()).toEqual([]);
    expect(screen.queryByText(OFFLINE_NOTICE)).toBeNull();
  });

  it('T22 «Show more» appends the next page and goes when there is none (expected)', async () => {
    const { names } = await seenOnline(page([trip(1), trip(2)], CURSOR));

    mockRequest.mockResolvedValueOnce(page([trip(3)]));
    await fireEvent.press(button('driver.trips.more'));
    expect(mockRequest).toHaveBeenLastCalledWith(
      'GET',
      `/drivers/me/trips?before=${CURSOR}`,
      { schema: tripPageSchema },
    );
    expect(rowNames()).toHaveLength(3);
    expect(rowNames().slice(0, 2)).toEqual(names);
    expect(rowNames()[2]).toContain('23.12.2026 16:05');
    noButton('driver.trips.more');
  });

  it('T22 a failed «Show more» keeps the rows, and its retry loads the page (failure)', async () => {
    const { names } = await seenOnline(page([trip(1), trip(2)], CURSOR));

    mockRequest.mockRejectedValueOnce(offline());
    await fireEvent.press(button('driver.trips.more'));
    expect(rowNames()).toEqual(names);
    expectDanger(t('driver.error.offline'));

    mockRequest.mockResolvedValueOnce(page([trip(3)]));
    await fireEvent.press(button('driver.action.retry'));
    expect(mockRequest).toHaveBeenCalledTimes(3);
    expect(mockRequest).toHaveBeenLastCalledWith(
      'GET',
      `/drivers/me/trips?before=${CURSOR}`,
      { schema: tripPageSchema },
    );
    expect(rowNames()).toHaveLength(3);
    expect(rowNames().slice(0, 2)).toEqual(names);
    expect(screen.queryByText(t('driver.error.offline'))).toBeNull();
  });

  it('T25 a row is one button that says everything, 44 px high, with a focus ring (edge)', async () => {
    mockRequest.mockResolvedValueOnce(
      page([
        trip(1, {
          time: '14:05',
          status: 'refused',
          reasonCode: 'decline_too_far',
          pickupArea: null,
        }),
      ]),
    );
    await render(<TripsScreen />);

    const only = screen.getByRole('button', { name: /23\.12\.2026 14:05/ });
    for (const part of [
      'Rajons nav norādīts',
      'Atteikts',
      'Pārāk tālu',
      'Piedāvātā maksa: €12.40',
    ]) {
      expect(only.props.accessibilityLabel).toContain(part);
    }
    const style = () => StyleSheet.flatten(only.props.style);
    expect(style().minHeight).toBeGreaterThanOrEqual(44);
    expect(style().outlineWidth).toBeUndefined();
    await fireEvent(only, 'focus');
    expect(style().outlineWidth).toBe(2);
  });
});

describe('TripsScreen never shows another driver’s trips (#322)', () => {
  it('T19 driver B, offline, does not get the page driver A left (failure)', async () => {
    const { view } = await seenOnline(page([trip(1), trip(2)]));
    await view.unmount();

    mockDriver = DRIVER_B;
    mockRequest.mockRejectedValueOnce(offline());
    await render(<TripsScreen />);
    expect(rowNames()).toEqual([]);
    expectDanger(t('driver.error.offline'));
  });

  it('T19 driver B replacing A on the open screen clears the rows at once (edge)', async () => {
    const { view } = await seenOnline(page([trip(1), trip(2)]));

    let fail!: (error: ApiError) => void;
    mockRequest.mockReturnValueOnce(
      new Promise<TripPage>((_, reject) => (fail = reject)),
    );
    mockDriver = DRIVER_B;
    await view.rerender(<TripsScreen />);
    // Before B's answer: once it is in, the rows would be gone either way.
    expect(rowNames()).toEqual([]);

    await act(async () => fail(offline()));
    expect(rowNames()).toEqual([]);
    expectDanger(t('driver.error.offline'));
  });

  it('T25 the list is the only scroll view: React Native rejects a list inside another (edge)', async () => {
    await seenOnline(page([trip(1)]));
    const scrollViews = screen.container.queryAll(
      (node) => node.type === 'RCTScrollView',
    );
    expect(scrollViews).toHaveLength(1);
  });

  it('T19 signing out redirects and leaves no rows (edge)', async () => {
    const { view } = await seenOnline(page([trip(1)]));
    mockDriver = null;
    await view.rerender(<TripsScreen />);
    expect(rowNames()).toEqual([]);
    expect(screen.getByTestId('redirect')).toHaveTextContent('/');
  });
});
