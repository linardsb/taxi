import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  colors,
  formatMessage,
  splitFare,
  tripDetailSchema,
  tripPageSchema,
  type Trip,
  type TripDetail,
} from '@taxi/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Storage from 'expo-sqlite/kv-store';
import { StyleSheet } from 'react-native';
import { ApiError } from '@/features/auth';
import { TripScreen } from './trip-screen';
import { TripsScreen } from './trips-screen';

const mockRequest = jest.fn();
// One object for every render: the screen's effect depends on it.
const mockSession = {
  state: {
    status: 'signedIn',
    session: {
      accessToken: 'token',
      user: { id: 'd0000000-0000-4000-8000-00000000000a' },
    },
  },
  api: { request: mockRequest },
};
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSession,
}));

const t = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

const TRIP_ID = '10000000-0000-4000-8000-000000000001';
const provided: Trip = {
  id: TRIP_ID,
  day: '2026-12-23',
  time: '14:05',
  status: 'provided',
  reasonCode: null,
  pickupArea: 'Centrs',
  fareCents: 1240,
};
const refused: Trip = {
  ...provided,
  status: 'refused',
  reasonCode: 'decline_too_far',
};
const other: Trip = {
  ...provided,
  id: '10000000-0000-4000-8000-000000000002',
  time: '15:05',
  pickupArea: 'Teika',
  fareCents: 990,
};
const detail = (trip: Trip, split: TripDetail['split']): TripDetail =>
  tripDetailSchema.parse({
    ...trip,
    pickup: 'Brīvības iela 1',
    destination: 'Lidosta Rīga',
    split,
  });

const offline = () => new ApiError(0, 'offline');
const retryButton = () =>
  screen.queryByRole('button', { name: t('driver.action.retry') });
const expectDanger = (text: string) =>
  expect(
    StyleSheet.flatten(screen.getByText(text).parent?.props.style).borderColor,
  ).toBe(colors.danger);

/** Leaves a page on the phone the way a driver does: by having seen it. */
async function seenInList(trips: Trip[]) {
  mockRequest.mockResolvedValueOnce(
    tripPageSchema.parse({ trips, nextBefore: null }),
  );
  const list = await render(<TripsScreen />);
  expect(screen.getByText('Teika')).toBeTruthy();
  await list.unmount();
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockRequest.mockReset();
  jest.mocked(useLocalSearchParams).mockReturnValue({ tripId: TRIP_ID });
  // The faked store outlives a test.
  await Storage.setItemAsync('sakta.driver.trips', '{}');
});

describe('TripScreen (#322)', () => {
  it('T23 a provided trip: both addresses and the receipt (expected)', async () => {
    mockRequest.mockResolvedValueOnce(
      detail(provided, splitFare(1240, { pct: 15, source: 'platform_base' })),
    );
    await render(<TripScreen />);
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      `/drivers/me/trips/${TRIP_ID}`,
      { schema: tripDetailSchema },
    );
    expect(screen.getByTestId('receipt-net')).toHaveTextContent(/€10\.54/);
    expect(screen.getByText(/Brīvības iela 1/)).toBeTruthy();
    expect(screen.getByText(/Lidosta Rīga/)).toBeTruthy();
    expect(screen.queryByText(/Piedāvātā maksa/)).toBeNull();
  });

  it('T23 a refused trip: both addresses, the quoted fare, no receipt (edge)', async () => {
    mockRequest.mockResolvedValueOnce(detail(refused, null));
    await render(<TripScreen />);
    expect(screen.getByText('Piedāvātā maksa: €12.40')).toBeTruthy();
    expect(screen.getByText(/Brīvības iela 1/)).toBeTruthy();
    expect(screen.getByText(/Lidosta Rīga/)).toBeTruthy();
    expect(screen.queryByTestId('receipt')).toBeNull();
  });

  it('T24 offline it is the saved row: no address, no receipt (edge)', async () => {
    await seenInList([other, provided]);

    mockRequest.mockRejectedValueOnce(offline());
    await render(<TripScreen />);
    for (const fact of [
      '23.12.2026 14:05',
      'Centrs',
      'Veikts',
      'Brauciena maksa: €12.40',
      t('driver.trips.offline'),
    ]) {
      expect(screen.getByText(fact)).toBeTruthy();
    }
    expect(screen.queryByText('Teika')).toBeNull();
    expect(screen.queryByText(/Iekāpšana|Galamērķis/)).toBeNull();
    expect(screen.queryByTestId('receipt')).toBeNull();
  });

  it('T24 offline without the row saved is an error with a retry that works (failure)', async () => {
    await seenInList([other]);

    mockRequest.mockRejectedValueOnce(offline());
    await render(<TripScreen />);
    expectDanger(t('driver.error.offline'));
    expect(screen.queryByText('Teika')).toBeNull();
    expect(screen.queryByText(t('driver.trips.offline'))).toBeNull();

    mockRequest.mockResolvedValueOnce(detail(refused, null));
    await fireEvent.press(retryButton()!);
    expect(screen.getByText('Piedāvātā maksa: €12.40')).toBeTruthy();
    expect(screen.queryByText(t('driver.error.offline'))).toBeNull();
  });

  it('T24 a trip that is not there offers no retry, only the way back (failure)', async () => {
    mockRequest.mockRejectedValueOnce(new ApiError(404, 'trip_not_found'));
    await render(<TripScreen />);
    expect(screen.getByText('Brauciens nav atrasts')).toBeTruthy();
    expect(retryButton()).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', { name: t('driver.action.done') }),
    );
    expect(useRouter().back).toHaveBeenCalledTimes(1);
  });

  it('T26 a named spinner until the answer (edge)', async () => {
    let answer!: (value: TripDetail) => void;
    mockRequest.mockReturnValueOnce(
      new Promise<TripDetail>((resolve) => (answer = resolve)),
    );
    await render(<TripScreen />);
    const spinner = { name: t('driver.trips.loading') };
    expect(screen.getByRole('progressbar', spinner)).toBeTruthy();
    await act(async () => answer(detail(refused, null)));
    expect(screen.queryByRole('progressbar', spinner)).toBeNull();
  });
});
