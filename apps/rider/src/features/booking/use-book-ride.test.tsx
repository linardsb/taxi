import {
  act,
  render,
  screen,
  userEvent,
  waitFor,
} from '@testing-library/react-native';
import { IDEMPOTENCY_KEY_HEADER, formatMessage } from '@taxi/shared';
import { AccessibilityInfo, Pressable, Text } from 'react-native';
import { ApiError } from '@/features/auth';
import { initialDraft, type BookingDraft } from './booking-draft';
import { useBookRide, type BookedRide } from './use-book-ride';

const mockRequest = jest.fn();
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => ({
    state: { status: 'signedOut', session: null },
    api: { request: mockRequest },
    signIn: jest.fn(),
    signOut: jest.fn(),
    onBeforeSignOut: jest.fn(),
  }),
}));

const point = (address: string) => ({
  location: { lat: 56.9496, lng: 24.1052 },
  address,
});

const DRAFT: BookingDraft = {
  ...initialDraft('11111111-1111-4111-8111-111111111111'),
  pickup: point('Brīvības 1'),
  dropoff: point('Lidosta RIX'),
};

const BOOKED: BookedRide = { id: 'ride-1', orderId: 'order-1' };
const RIDE = { ride: BOOKED, split: {} };

let lastBooked: BookedRide | null | undefined;

function Harness({
  draft = DRAFT,
  pickupPin = false,
  announceArrival = false,
}: {
  draft?: BookingDraft;
  pickupPin?: boolean;
  announceArrival?: boolean;
}) {
  const { book, busy, error } = useBookRide(draft, {
    pickupPin,
    announceArrival,
  });
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="book"
        onPress={() => void book().then((ride) => (lastBooked = ride))}
      >
        <Text>{busy ? 'busy' : 'idle'}</Text>
      </Pressable>
      <Text>{error === null ? 'no-error' : formatMessage('lv', error)}</Text>
    </>
  );
}

describe('useBookRide', () => {
  let announce: jest.SpyInstance;
  beforeEach(() => {
    mockRequest.mockReset();
    lastBooked = undefined;
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
  });
  afterEach(() => announce.mockRestore());

  it("books with the draft's key and announces it (expected)", async () => {
    mockRequest.mockResolvedValue(RIDE);
    await render(<Harness />);

    await userEvent.press(screen.getByRole('button', { name: 'book' }));

    await waitFor(() => expect(lastBooked).toEqual(BOOKED));
    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      '/rides',
      expect.objectContaining({
        headers: { [IDEMPOTENCY_KEY_HEADER]: DRAFT.idempotencyKey },
        body: {
          pickup: DRAFT.pickup,
          destination: DRAFT.dropoff,
          paymentMethod: 'card',
          vehicleCount: 1,
          options: { pickupPin: false, announceArrival: false },
        },
      }),
    );
    expect(announce).toHaveBeenCalledWith(
      formatMessage('lv', 'rider.a11y.ride_requested'),
    );
  });

  it('sends the pickup-PIN opt-in when the rider switched it on (expected — #258)', async () => {
    mockRequest.mockResolvedValue(RIDE);
    await render(<Harness pickupPin />);

    await userEvent.press(screen.getByRole('button', { name: 'book' }));

    await waitFor(() => expect(lastBooked).toEqual(BOOKED));
    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      '/rides',
      expect.objectContaining({
        body: expect.objectContaining({
          options: { pickupPin: true, announceArrival: false },
        }),
      }),
    );
  });

  it('sends the arrival-announce opt-in when the rider switched it on (expected — #259)', async () => {
    mockRequest.mockResolvedValue(RIDE);
    await render(<Harness announceArrival />);

    await userEvent.press(screen.getByRole('button', { name: 'book' }));

    await waitFor(() => expect(lastBooked).toEqual(BOOKED));
    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      '/rides',
      expect.objectContaining({
        body: expect.objectContaining({
          options: { pickupPin: false, announceArrival: true },
        }),
      }),
    );
  });

  it('retries a 409 with the SAME key and resolves to the ride (edge — E5)', async () => {
    mockRequest
      .mockRejectedValueOnce(
        new ApiError(409, 'idempotent_request_in_progress'),
      )
      .mockResolvedValueOnce(RIDE);
    await render(<Harness />);

    await userEvent.press(screen.getByRole('button', { name: 'book' }));

    await waitFor(() => expect(lastBooked).toEqual(BOOKED));
    expect(mockRequest).toHaveBeenCalledTimes(2);
    // Minting a new key would book a SECOND car — the exact failure
    // `RIDE_IDEMPOTENCY_PENDING` exists to prevent.
    const keys = mockRequest.mock.calls.map(
      (c) =>
        (c[2] as { headers: Record<string, string> }).headers[
          IDEMPOTENCY_KEY_HEADER
        ],
    );
    expect(keys).toEqual([DRAFT.idempotencyKey, DRAFT.idempotencyKey]);
  });

  it('stops after one automatic retry rather than looping against a booking route (edge)', async () => {
    mockRequest.mockRejectedValue(
      new ApiError(409, 'idempotent_request_in_progress'),
    );
    await render(<Harness />);

    await userEvent.press(screen.getByRole('button', { name: 'book' }));

    await waitFor(() => expect(lastBooked).toBeNull());
    expect(mockRequest).toHaveBeenCalledTimes(2);
    await screen.findByText(
      formatMessage('lv', 'rider.error.idempotent_request_in_progress'),
    );
  });

  it('reports offline and keeps the key so the same tap can be retried (failure — E6)', async () => {
    mockRequest.mockRejectedValue(new ApiError(0, 'offline'));
    await render(<Harness />);

    await userEvent.press(screen.getByRole('button', { name: 'book' }));

    await screen.findByText(formatMessage('lv', 'rider.error.offline'));
    expect(lastBooked).toBeNull();
    // No automatic retry on a network failure, and no new key: the draft still
    // holds the one this attempt used.
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(DRAFT.idempotencyKey).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('never shows a failure that arrives after the address changed (failure — #16)', async () => {
    let reject: (reason: ApiError) => void = () => undefined;
    mockRequest.mockReturnValue(
      new Promise((_resolve, r) => {
        reject = r;
      }),
    );
    const view = await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'book' }));
    expect(screen.getByText('busy')).toBeTruthy();

    await view.rerender(
      <Harness draft={{ ...DRAFT, pickup: point('Skolas 2') }} />,
    );
    await act(async () => reject(new ApiError(0, 'offline')));

    expect(screen.getByText('idle')).toBeTruthy();
    expect(screen.getByText('no-error')).toBeTruthy();
  });

  it('does not bring the failure back with the address it was about (edge — #16)', async () => {
    mockRequest.mockRejectedValue(new ApiError(0, 'offline'));
    const view = await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'book' }));
    await screen.findByText(formatMessage('lv', 'rider.error.offline'));

    await view.rerender(
      <Harness draft={{ ...DRAFT, dropoff: point('Skolas 2') }} />,
    );
    // The same point objects, as a saved place tapped again hands back.
    await view.rerender(<Harness draft={DRAFT} />);

    expect(screen.getByText('no-error')).toBeTruthy();
  });

  it('keeps the failure when only the number of cars changes (edge — #16)', async () => {
    mockRequest.mockRejectedValue(new ApiError(0, 'offline'));
    const view = await render(<Harness />);
    await userEvent.press(screen.getByRole('button', { name: 'book' }));
    await screen.findByText(formatMessage('lv', 'rider.error.offline'));

    await view.rerender(
      <Harness
        draft={{
          ...DRAFT,
          vehicleCount: 2,
          idempotencyKey: '22222222-2222-4222-8222-222222222222',
        }}
      />,
    );

    expect(
      screen.getByText(formatMessage('lv', 'rider.error.offline')),
    ).toBeTruthy();
  });
});
