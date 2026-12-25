import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import {
  driverRideSchema,
  formatMessage,
  type DriverRide,
  type RideStatus,
} from '@taxi/shared';
import {
  ActiveRideProvider,
  useActiveRide,
  type ActiveRideContextValue,
} from '@/features/active-ride';
import { ApiError, type RequestOptions } from '@/features/auth';
import { PushRegistrar } from '@/features/push';
import { GateScreen } from './gate-screen';
import { MeProvider } from './use-me';

/**
 * The gate against a `me` read at cold start and never since (#371): the
 * real `MeProvider`, `ActiveRideProvider` and `PushRegistrar`, so the tap on
 * a tray entry for a ride that has ended goes through the same hops it does
 * on the phone. The router mock does not route: the gate is unmounted and
 * remounted by hand, under providers that stay mounted.
 */
const DRIVER_ID = 'd0000000-0000-4000-8000-000000000001';
const RIDE_ID = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const AT = '2026-12-25T10:00:00.000Z';

const mockRequest = jest.fn();
// ONE session object and ONE `api`: `MeProvider` loads again whenever `api`
// changes identity, so a fresh one per render would read forever.
const mockSession = {
  state: {
    status: 'signedIn',
    session: { accessToken: 'token', user: { id: DRIVER_ID } },
  },
  api: { request: mockRequest },
  signOut: jest.fn(),
  onBeforeSignOut: () => () => undefined,
};
// The REAL `ApiError`: the providers branch on `instanceof`.
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSession,
}));

jest.mock('@/features/location', () => ({
  getLocationRuntime: () => ({ subscribe: () => () => undefined }),
}));

// Stable functions: `PushRegistrar` reinstalls its tap handler when they change.
const mockOffers = { receive: jest.fn(), hasCard: () => false };
jest.mock('@/features/offers', () => ({
  ...jest.requireActual<typeof import('@/features/offers')>(
    '@/features/offers',
  ),
  useOffers: () => mockOffers,
}));

const router = jest
  .requireMock<{
    useRouter: () => { navigate: jest.Mock; replace: jest.Mock };
  }>('expo-router')
  .useRouter();

const t = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

/** `GET /drivers/me` as the api sends it, for an approved driver with a car. */
const meWith = (activeRideId: string | null) => ({
  profile: { userId: DRIVER_ID, approvalStatus: 'approved' },
  vehicles: [
    {
      id: 'e0000000-0000-4000-8000-000000000001',
      driverId: DRIVER_ID,
      plate: 'AB-1234',
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      passengerSeats: 4,
    },
  ],
  activeRideId,
  licence: null,
  approval: null,
});

const ride = (status: RideStatus): DriverRide =>
  driverRideSchema.parse({
    id: RIDE_ID,
    orderId: '11111111-2222-4333-8444-555555555555',
    status,
    riderId: '99999999-8888-4777-8666-555555555555',
    driverId: DRIVER_ID,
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
    createdAt: '2026-12-25T09:00:00.000Z',
    updatedAt: '2026-12-25T09:00:00.000Z',
    rider: { displayName: 'Anna', phone: '+37120000003' },
  });

/** Answers to `GET /drivers/me`, in order; an `Error` is thrown, a promise awaited. */
let meReads: (object | Error | Promise<object>)[] = [];
/** What `GET /rides/:RIDE_ID` answers now. */
let rideNow: RideStatus = 'accepted';

const count = (method: string, path: string) =>
  mockRequest.mock.calls.filter(([m, p]) => m === method && p === path).length;
const meGets = () => count('GET', '/drivers/me');
const rideGets = () => count('GET', `/rides/${RIDE_ID}`);

let ctx: ActiveRideContextValue | null = null;
function Probe() {
  const value = useActiveRide();
  useEffect(() => {
    ctx = value;
  });
  return <Text testID="ride-held">{value.state.rideId ?? ''}</Text>;
}

/** The gate in a fixed slot, so toggling it keeps every provider mounted. */
const app = (showGate: boolean) => (
  <MeProvider>
    <ActiveRideProvider>
      <PushRegistrar />
      <Probe />
      {showGate ? <GateScreen /> : null}
    </ActiveRideProvider>
  </MeProvider>
);

type TapListener = Parameters<
  typeof Notifications.addNotificationResponseReceivedListener
>[0];
let tap: TapListener | null = null;

/** A tray tap carrying `data` — through the real `routeNotification`. */
async function tapWith(data: unknown) {
  await act(async () => {
    tap?.({
      notification: { request: { content: { data } } },
    } as unknown as Notifications.NotificationResponse);
  });
}

const redirect = () => screen.getByTestId('redirect');

describe('GateScreen — a `me` older than the ride that ended (#371)', () => {
  let announce: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    ctx = null;
    tap = null;
    meReads = [];
    rideNow = 'accepted';
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
    jest
      .mocked(Notifications.addNotificationResponseReceivedListener)
      .mockImplementation((listener) => {
        tap = listener;
        return {
          remove: jest.fn(),
        } as unknown as Notifications.EventSubscription;
      });
    mockRequest.mockImplementation(
      async (method: string, path: string, opts?: RequestOptions<unknown>) => {
        if (method === 'GET' && path === '/drivers/me') {
          const next = meReads.shift();
          if (next === undefined) {
            throw new Error('test: no GET /drivers/me answer queued');
          }
          if (next instanceof Error) throw next;
          return opts?.schema?.parse(await next);
        }
        if (method === 'GET' && path === `/rides/${RIDE_ID}`) {
          return ride(rideNow);
        }
        return undefined;
      },
    );
  });
  afterEach(() => announce.mockRestore());

  /**
   * The issue's sequence up to the remount: cold start mid-ride, the ride
   * completes and the driver presses Done, the gate is gone, the spies are
   * cleared, and the announce push for that ride is tapped with nothing held.
   * Returns `rerender` with the gate still unmounted.
   */
  async function rideEndedThenTapped() {
    meReads.push(meWith(RIDE_ID));
    rideNow = 'in_progress';
    const { rerender } = await render(app(true));
    await waitFor(() => expect(tap).not.toBeNull());
    await waitFor(() => expect(redirect()).toHaveTextContent('/active-ride'));
    await waitFor(() => expect(ctx?.state.ride?.status).toBe('in_progress'));
    expect(rideGets()).toBe(1);
    // The router leaves the gate once it redirects.
    await rerender(app(false));

    rideNow = 'completed';
    await act(async () => ctx!.reload());
    await waitFor(() => expect(ctx?.state.ended?.kind).toBe('completed'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(t('driver.ride.completed_title'));
    await act(async () => ctx!.dismiss());
    expect(ctx!.state.rideId).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/home');

    mockRequest.mockClear();
    announce.mockClear();
    router.replace.mockClear();
    router.navigate.mockClear();

    await tapWith({ kind: 'announce_requested', rideId: RIDE_ID, at: AT });
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/');
    return rerender;
  }

  it('T1 (#371): a tap on a tray entry for a ride already done re-reads me and goes home, silently (failure — the issue)', async () => {
    const rerender = await rideEndedThenTapped();

    meReads.push(meWith(null));
    await rerender(app(true));

    await waitFor(() => expect(redirect()).toHaveTextContent('/home'));
    await act(async () => {});
    expect(rideGets()).toBe(0);
    expect(announce).not.toHaveBeenCalled();
    expect(meGets()).toBe(1);
  });

  it('T2 (#371, #15): a cold start mid-ride reads me once, opens the ride, and goes to it (expected)', async () => {
    meReads.push(meWith(RIDE_ID));
    rideNow = 'accepted';
    await render(app(true));

    await waitFor(() => expect(redirect()).toHaveTextContent('/active-ride'));
    await waitFor(() => expect(rideGets()).toBe(1));
    await waitFor(() => expect(ctx?.state.ride?.status).toBe('accepted'));
    await act(async () => {});
    expect(meGets()).toBe(1);
    expect(rideGets()).toBe(1);
    expect(redirect()).toHaveTextContent('/active-ride');
  });

  it('T3 (#371): a failed re-read on the remount shows the offline banner and opens nothing, until Retry (failure)', async () => {
    const rerender = await rideEndedThenTapped();

    meReads.push(new ApiError(0, 'offline'));
    await rerender(app(true));

    await screen.findByText(t('driver.error.offline'));
    await act(async () => {});
    expect(rideGets()).toBe(0);
    expect(screen.queryByTestId('redirect')).toBeNull();

    meReads.push(meWith(null));
    await fireEvent.press(screen.getByText(t('driver.action.retry')));

    await waitFor(() => expect(redirect()).toHaveTextContent('/home'));
    expect(rideGets()).toBe(0);
  });

  it('T5 (#371): while the re-read is out the gate shows a labelled spinner, not a redirect (edge)', async () => {
    const rerender = await rideEndedThenTapped();

    let answer: (me: object) => void = () => undefined;
    meReads.push(
      new Promise<object>((resolve) => {
        answer = resolve;
      }),
    );
    await rerender(app(true));

    // Shown on every tap with no ride held, so a screen reader must hear it.
    expect(screen.getByLabelText(t('driver.loading'))).toBeTruthy();
    expect(screen.queryByTestId('redirect')).toBeNull();

    await act(async () => answer(meWith(null)));
    await waitFor(() => expect(redirect()).toHaveTextContent('/home'));
    expect(rideGets()).toBe(0);
  });
});
