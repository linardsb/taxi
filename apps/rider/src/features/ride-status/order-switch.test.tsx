import { formatMessage } from '@taxi/shared';
import { router, Stack } from 'expo-router';
import { userEvent } from '@testing-library/react-native';
import {
  act,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';
import { AccessibilityInfo } from 'react-native';
import { ApiError } from '@/features/auth';
import { StatusScreen } from './status-screen';
import type { OrderLeg } from './use-ride-status';

/**
 * The switch between the rider's live orders on `/book/status` (#22). On the
 * REAL router: which order is in front, and whether it is a fresh screen, is
 * the router's answer, not a stub's. `jest.setup.ts` fakes `expo-router` for
 * everyone else. The ride, card and tracking hooks are faked as in
 * `status-screen.test.tsx`; `useOtherOrder` is real, fed by `GET /rides`.
 */
jest.mock('expo-router', () => jest.requireActual('expo-router'));

const mockRequest = jest.fn();
// One object, as the real session is: a fresh `api` re-fires every read.
const mockSessionContext = {
  state: { status: 'signedOut', session: null },
  api: { request: mockRequest },
};
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSessionContext,
}));

/** Both orders read the same, so only a fresh screen speaks and takes focus. */
const mockStatus = {
  status: 'requested',
  previousStatus: null,
  cancelReasonCode: null,
  stillSearching: false,
  connected: true,
  joined: true,
  linkAttempted: true,
  pickupPin: null,
  announceArrival: false,
  orderRead: true,
  legs: [] as OrderLeg[],
};
/** The socket's link, which a case drops and restores under mounted screens. */
const mockLink = {
  connected: true,
  listeners: new Set<() => void>(),
  set(connected: boolean) {
    this.connected = connected;
    for (const listener of this.listeners) listener();
  },
};
jest.mock('./use-ride-status', () => {
  const { useSyncExternalStore } =
    jest.requireActual<typeof import('react')>('react');
  const subscribe = (listener: () => void) => {
    mockLink.listeners.add(listener);
    return () => void mockLink.listeners.delete(listener);
  };
  return {
    useRideStatus: () => ({
      ...mockStatus,
      connected: useSyncExternalStore(subscribe, () => mockLink.connected),
    }),
  };
});
jest.mock('./use-trip-card', () => ({
  useTripCard: () => ({ card: null, failed: false }),
}));
jest.mock('./use-live-tracking', () => ({ useLiveTracking: () => null }));

const t = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

/** Two orders, A booked before B. */
const A = {
  rideId: '0a000000-0000-4000-8000-00000000000a',
  orderId: '0a000000-0000-4000-8000-0000000000aa',
};
/** A second car of A's order: `GET /rides` answers one row per car. */
const A2 = {
  rideId: '0a000000-0000-4000-8000-0000000000a2',
  orderId: A.orderId,
};
const B = {
  rideId: '0b000000-0000-4000-8000-00000000000b',
  orderId: '0b000000-0000-4000-8000-0000000000bb',
};
const statusOf = (o: typeof A) =>
  `/book/status?rideId=${o.rideId}&orderId=${o.orderId}`;

/** What `GET /rides` answers: the rider's live cars, oldest first. */
let live: (typeof A)[] = [];
/** Whether `GET /rides` fails, as on a weak signal. */
let listFails = false;
const listReads = () =>
  mockRequest.mock.calls.filter(([m, p]) => m === 'GET' && p === '/rides')
    .length;

const open = (initialUrl: string) =>
  renderRouter(
    {
      _layout: () => <Stack />,
      'book/index': () => null,
      'book/status': StatusScreen,
    },
    { initialUrl },
  );

const switchButton = () =>
  screen.queryByRole('button', { name: t('rider.order.switch') });

describe('the switch between live orders on /book/status (#22)', () => {
  let announce: jest.SpyInstance;
  let focus: jest.SpyInstance;
  beforeEach(() => {
    mockRequest.mockReset();
    mockLink.connected = true;
    listFails = false;
    mockRequest.mockImplementation(async (method: string, path: string) => {
      if (method !== 'GET' || path !== '/rides') return undefined;
      if (listFails) throw new ApiError(0, 'offline');
      return { rides: live };
    });
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
    focus = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation();
  });
  afterEach(() => {
    announce.mockRestore();
    focus.mockRestore();
  });

  /** Presses the switch and expects `to`'s status on a fresh screen. */
  async function switchTo(app: ReturnType<typeof open>, to: typeof A) {
    const focused = focus.mock.calls.length;
    announce.mockClear();
    await userEvent.press(switchButton()!);

    expect(app.getPathname()).toBe('/book/status');
    expect(app.getSearchParams()).toEqual(to);
    // A fresh screen: its title takes focus and its status line is spoken,
    // though both orders read the same.
    expect(focus.mock.calls.length).toBeGreaterThan(focused);
    expect(announce).toHaveBeenCalledWith(t('rider.status.searching'));
  }

  it('reads the orders again on return, and switches each way on a fresh screen (expected — #22)', async () => {
    live = [A, A2];
    const app = open(statusOf(A));
    await app;
    await waitFor(() => expect(listReads()).toBe(1));
    expect(switchButton()).toBeNull();

    // «Pasūtīt citu auto»: `/book` over A, and the booking replaces it with B.
    live = [A, A2, B];
    await act(async () => router.push('/book'));
    await act(async () => router.replace(statusOf(B)));
    expect(
      await screen.findByRole('button', { name: t('rider.order.switch') }),
    ).toBeTruthy();

    // Back to A, which mounted knowing only itself: the return reads again.
    const reads = listReads();
    const focused = focus.mock.calls.length;
    await act(async () => router.back());
    expect(app.getSearchParams()).toEqual(A);
    await waitFor(() => expect(listReads()).toBe(reads + 1));
    // `/book/status` alone takes focus back to its title on return (#22).
    expect(focus.mock.calls.length).toBeGreaterThan(focused);
    await screen.findByRole('button', { name: t('rider.order.switch') });

    await switchTo(app, B);
    await switchTo(app, A);
  });

  it('reads the orders again when the socket connects after the read on return failed (failure — #22)', async () => {
    live = [A];
    const app = open(statusOf(A));
    await app;
    await waitFor(() => expect(listReads()).toBe(1));

    // B is booked on `/book`, and the link drops before the rider is back.
    live = [A, B];
    await act(async () => router.push('/book'));
    await act(async () => mockLink.set(false));
    listFails = true;
    const reads = listReads();
    await act(async () => router.back());
    await waitFor(() => expect(listReads()).toBe(reads + 1));
    expect(switchButton()).toBeNull();

    listFails = false;
    await act(async () => mockLink.set(true));
    await screen.findByRole('button', { name: t('rider.order.switch') });
    await switchTo(app, B);
  });

  it('cancelling a one-car order keeps the rider where the other order is one tap away (edge — #22)', async () => {
    live = [A, B];
    const app = open(statusOf(A));
    await app;
    await screen.findByRole('button', { name: t('rider.order.switch') });

    await userEvent.press(
      screen.getByRole('button', { name: t('rider.status.cancel') }),
    );
    await userEvent.press(
      screen.getByRole('button', { name: t('reason.rider_changed_plans') }),
    );
    await userEvent.press(
      screen.getByRole('button', { name: t('rider.cancel.confirm') }),
    );
    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith(
        'POST',
        `/rides/${A.rideId}/cancel`,
        { body: { reasonCode: 'rider_changed_plans', reasonText: null } },
      ),
    );

    expect(app.getPathname()).toBe('/book/status');
    await switchTo(app, B);
  });
});
