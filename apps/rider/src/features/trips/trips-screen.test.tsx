import { act, render, screen, userEvent } from '@testing-library/react-native';
import {
  riderTripPageSchema,
  type RiderTrip,
  type RiderTripPage,
} from '@taxi/shared';
import { AccessibilityInfo } from 'react-native';
import { ApiError } from '@/features/auth';
import { TripsScreen } from './trips-screen';

/** What the api answers. Queue answers here, never on `mockRequest`. */
const mockServer = jest.fn<Promise<unknown>, [method: string, path: string]>();
/** Parses like the real client, so an answer off the contract fails the test. */
const mockRequest = jest.fn(
  async (
    method: string,
    path: string,
    opts?: { schema?: { parse(input: unknown): unknown } },
  ) => {
    const raw = await mockServer(method, path);
    return opts?.schema ? opts.schema.parse(raw) : raw;
  },
);
const mockSessionContext = {
  state: { status: 'signedOut', session: null },
  api: { request: mockRequest },
};
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSessionContext,
}));

const router = jest.requireMock<typeof import('expo-router')>('expo-router');
const { push, navigate, dismissTo } = router.useRouter();

const id = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
/** Not the id of any row: only the api knows where the next page starts. */
const CURSOR = '20000000-0000-4000-8000-000000000000';
const FIRST_PATH = '/riders/me/trips';
const NEXT_PATH = `/riders/me/trips?before=${CURSOR}`;

const LOADING = 'Ielādē…';
const EMPTY = 'Braucienu vēl nav';
const OFFLINE = 'Nav savienojuma ar serveri.';
const MORE = 'Rādīt vairāk';
const RETRY = 'Mēģināt vēlreiz';

const trip = (n: number, over: Partial<RiderTrip> = {}): RiderTrip => ({
  id: id(n),
  day: '2026-12-23',
  time: `1${5 - n}:05`,
  status: 'provided',
  pickup: 'Hanzas iela, Rīga',
  destination: 'Teika, Rīga',
  fareCents: 1240,
  ...over,
});
const page = (
  trips: RiderTrip[],
  nextBefore: string | null = null,
): RiderTripPage => ({ trips, nextBefore });
const offline = () => new ApiError(0, 'offline');

/** An answer the test gives when it is ready, so the wait itself can be seen. */
function pendingAnswer() {
  let answer!: (value: RiderTripPage) => void;
  let fail!: (cause: Error) => void;
  mockServer.mockReturnValueOnce(
    new Promise((resolve, reject) => {
      answer = resolve;
      fail = reject;
    }),
  );
  return {
    answer: (value: RiderTripPage) => act(async () => answer(value)),
    fail: (cause: Error) => act(async () => fail(cause)),
  };
}

const rows = () => screen.queryAllByTestId(/^trip-/);
const rowIds = () => rows().map((row) => row.props.testID as string);
const rowLabels = () =>
  rows().map((row) => row.props.accessibilityLabel as string);
const button = (name: string) => screen.queryByRole('button', { name });
const press = (name: string) =>
  userEvent.press(screen.getByRole('button', { name }));
const paths = () => mockServer.mock.calls.map(([, path]) => path);

describe('TripsScreen (#17)', () => {
  let announce: jest.SpyInstance;
  let focusSpy: jest.SpyInstance;
  const spoken = () => announce.mock.calls.map(([text]) => text as string);
  const timesSpoken = (text: string) =>
    spoken().filter((said) => said === text).length;

  beforeEach(() => {
    mockServer.mockReset();
    mockRequest.mockClear();
    for (const go of [push, navigate, dismissTo]) (go as jest.Mock).mockReset();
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

  it('T7 lists the rides in the order served, each read as one sentence (expected)', async () => {
    mockServer.mockResolvedValueOnce(page([trip(1), trip(2)]));
    await render(<TripsScreen />);

    const row = await screen.findByLabelText(
      '23.12.2026 14:05. No: Hanzas iela, Rīga. Uz: Teika, Rīga. Brauciens ir pabeigts. Cena: €12.40',
    );
    // One stop for the screen reader, and nothing to press.
    expect(row.props.accessible).toBe(true);
    expect(row.props.accessibilityRole).toBeUndefined();
    expect(screen.queryByRole('button', { name: /23\.12\.2026/ })).toBeNull();
    expect(rowIds()).toEqual([`trip-${id(1)}`, `trip-${id(2)}`]);
    expect(rowLabels()[1]).toContain('23.12.2026 13:05');
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(mockRequest).toHaveBeenCalledWith('GET', FIRST_PATH, {
      schema: riderTripPageSchema,
    });
  });

  it('T8 says who cancelled, and names no price for a cancelled ride (edge)', async () => {
    mockServer.mockResolvedValueOnce(
      page([
        trip(1, { status: 'refused', fareCents: null }),
        trip(2, { status: 'cancelled', fareCents: null }),
      ]),
    );
    await render(<TripsScreen />);

    await screen.findByText('Šoferis atcēla braucienu');
    const [refused, cancelled] = rowLabels();
    expect(refused).toContain('Šoferis atcēla braucienu');
    expect(cancelled).toContain('Brauciens ir atcelts');
    expect(refused).not.toContain('€');
    expect(cancelled).not.toContain('€');
  });

  it('T9 says it is loading, then that there are no rides yet (edge)', async () => {
    const first = pendingAnswer();
    await render(<TripsScreen />);
    expect(screen.getByText(LOADING)).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(spoken()).toEqual([LOADING]);

    await first.answer(page([]));
    expect(screen.getByText(EMPTY)).toBeTruthy();
    expect(screen.queryByText(LOADING)).toBeNull();
    expect(spoken()).toEqual([LOADING, EMPTY]);
    expect(button(MORE)).toBeNull();
  });

  it('T10 offline is spoken again when the retry fails too, and never reads as empty (failure)', async () => {
    mockServer.mockRejectedValueOnce(offline());
    await render(<TripsScreen />);
    await screen.findByText(OFFLINE);
    expect(timesSpoken(OFFLINE)).toBe(1);
    expect(screen.queryByText(EMPTY)).toBeNull();

    const retry = pendingAnswer();
    await press(RETRY);
    expect(screen.queryByText(EMPTY)).toBeNull();
    await retry.fail(offline());
    expect(screen.getByText(OFFLINE)).toBeTruthy();
    expect(timesSpoken(OFFLINE)).toBe(2);
    expect(screen.queryByText(EMPTY)).toBeNull();

    mockServer.mockResolvedValueOnce(page([trip(1), trip(2)]));
    await press(RETRY);
    await screen.findByTestId(`trip-${id(1)}`);
    expect(rowIds()).toEqual([`trip-${id(1)}`, `trip-${id(2)}`]);
    expect(screen.queryByText(OFFLINE)).toBeNull();
    expect(button(RETRY)).toBeNull();
    expect(timesSpoken(OFFLINE)).toBe(2);
    expect(timesSpoken(EMPTY)).toBe(0);
    expect(paths()).toEqual([FIRST_PATH, FIRST_PATH, FIRST_PATH]);
  });

  it('T11 «Rādīt vairāk» adds the next page below and goes after the last one (expected)', async () => {
    mockServer
      .mockResolvedValueOnce(page([trip(1), trip(2)], CURSOR))
      .mockResolvedValueOnce(page([trip(3)]));
    await render(<TripsScreen />);
    await screen.findByTestId(`trip-${id(2)}`);

    await press(MORE);
    await screen.findByTestId(`trip-${id(3)}`);
    expect(paths()).toEqual([FIRST_PATH, NEXT_PATH]);
    expect(rowIds()).toEqual([1, 2, 3].map((n) => `trip-${id(n)}`));
    expect(timesSpoken('Braucieni sarakstā: 3')).toBe(1);
    expect(button(MORE)).toBeNull();
  });

  it('T12 a failed «Rādīt vairāk» keeps the rows, and its retry asks for the same page (failure)', async () => {
    mockServer
      .mockResolvedValueOnce(page([trip(1), trip(2)], CURSOR))
      .mockRejectedValueOnce(offline())
      .mockResolvedValueOnce(page([trip(3)]));
    await render(<TripsScreen />);
    await screen.findByTestId(`trip-${id(2)}`);

    await press(MORE);
    await screen.findByText(OFFLINE);
    expect(rowIds()).toEqual([`trip-${id(1)}`, `trip-${id(2)}`]);

    await press(RETRY);
    await screen.findByTestId(`trip-${id(3)}`);
    expect(paths()).toEqual([FIRST_PATH, NEXT_PATH, NEXT_PATH]);
    expect(rowIds()).toEqual([1, 2, 3].map((n) => `trip-${id(n)}`));
    expect(screen.queryByText(OFFLINE)).toBeNull();
  });

  it('T13 moves focus to its one header, once (edge)', async () => {
    mockServer.mockResolvedValueOnce(page([trip(1)]));
    await render(<TripsScreen />);
    // After the answer, so a second move on a re-render would be counted.
    await screen.findByTestId(`trip-${id(1)}`);

    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('header')).toHaveTextContent('Braucienu vēsture');
  });

  it('T14 goes back to the open /book instead of pushing a second one (expected)', async () => {
    mockServer.mockResolvedValueOnce(page([]));
    await render(<TripsScreen />);
    await screen.findByText(EMPTY);

    await press('Pasūtīt jaunu braucienu');
    expect(dismissTo).toHaveBeenCalledTimes(1);
    expect(dismissTo).toHaveBeenCalledWith('/book');
    expect(navigate).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
