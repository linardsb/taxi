import * as Notifications from 'expo-notifications';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import { useEffect } from 'react';
import { AppState, Text } from 'react-native';
import { PushRegistrar } from './push-registrar';

/**
 * Which ride pushes an OPEN app shows (#326). On the REAL router: the rule is
 * about the screen in front of the rider, and a stubbed path would only prove
 * what the stub says. `jest.setup.ts` fakes `expo-router` for everyone else.
 */
jest.mock('expo-router', () => jest.requireActual('expo-router'));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({
    remove: jest.fn(),
  })),
  getLastNotificationResponseAsync: () => Promise.resolve(null),
}));

jest.mock('@/features/auth', () => ({
  useSession: () => ({
    state: { status: 'signedOut' },
    api: { request: jest.fn() },
    onBeforeSignOut: () => () => undefined,
  }),
}));

/** Stands in for the status screen: what it shows, and how often it mounted. */
const mounted = jest.fn();
function Status() {
  const { rideId, orderId } = useLocalSearchParams<{
    rideId: string;
    orderId: string;
  }>();
  useEffect(() => {
    mounted();
  }, []);
  return <Text testID="shown">{`${rideId} ${orderId}`}</Text>;
}

/** The app's own shape: the registrar beside the Stack, outside any screen. */
const open = (initialUrl: string) =>
  renderRouter(
    {
      _layout: () => (
        <>
          <PushRegistrar />
          <Stack />
        </>
      ),
      'book/index': () => null,
      'book/status': Status,
    },
    { initialUrl },
  );

/** A push about car `r-1` of order `o-7`, or of no order it names. */
const receive = (
  kind: string,
  order: { orderId?: string } = { orderId: 'o-7' },
) =>
  jest
    .mocked(Notifications.setNotificationHandler)
    .mock.calls.at(-1)![0]!
    .handleNotification({
      request: { content: { data: { kind, rideId: 'r-1', ...order } } },
    } as unknown as Notifications.Notification);

const tap = (data: { rideId: string; orderId?: string }) =>
  act(async () =>
    jest
      .mocked(Notifications.addNotificationResponseReceivedListener)
      .mock.calls.at(-1)![0]({
        notification: {
          request: { content: { data: { kind: 'ride_arrived', ...data } } },
        },
      } as unknown as Notifications.NotificationResponse),
  );

const SHOWN = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
};
const HIDDEN = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
};

describe.each(['ride_arrived', 'ride_cancelled'])(
  'a %s push while the app is open (#326)',
  (kind) => {
    beforeEach(() => {
      AppState.currentState = 'active';
    });

    it.each([
      ['/book', 'where a relaunched app opens (expected)'],
      ['/book?rideId=r-1&orderId=o-7', 'whatever its params say (edge)'],
      [
        '/book/status?rideId=r-4&orderId=o-8',
        "on another order's status (edge)",
      ],
    ])('is shown at %s, %s', async (url) => {
      await open(url);

      expect(await receive(kind)).toMatchObject(SHOWN);
    });

    it("is hidden only while its own order's status is in front (edge)", async () => {
      await open('/book');

      await act(async () =>
        router.navigate('/book/status?rideId=r-1&orderId=o-7'),
      );
      expect(await receive(kind)).toMatchObject(HIDDEN);

      await act(async () => router.replace('/book'));
      expect(await receive(kind)).toMatchObject(SHOWN);
    });

    it('is hidden while another car of its order is shown, but not while /book is open over that (edge — #22)', async () => {
      await open('/book/status?rideId=r-2&orderId=o-7');
      expect(await receive(kind)).toMatchObject(HIDDEN);

      await act(async () => router.push('/book'));
      expect(await receive(kind)).toMatchObject(SHOWN);

      await act(async () => router.back());
      expect(await receive(kind)).toMatchObject(HIDDEN);
    });

    it("is hidden by its ride while that ride's status is in front, when either side lacks the order id, and shown otherwise (edge — #22)", async () => {
      await open('/book/status?rideId=r-1&orderId=o-7');
      expect(await receive(kind, {})).toMatchObject(HIDDEN);

      // A status opened by a push without an order id has none in its route.
      await act(async () => router.replace('/book/status?rideId=r-1'));
      expect(await receive(kind)).toMatchObject(HIDDEN);

      await act(async () => router.replace('/book/status?rideId=r-4'));
      expect(await receive(kind, {})).toMatchObject(SHOWN);
    });
  },
);

describe('tapping a ride push while the app is open (#22)', () => {
  beforeEach(() => mounted.mockClear());

  it('opens the status screen on that car of that order (expected)', async () => {
    await open('/book');

    await tap({ rideId: 'r-2', orderId: 'o-7' });

    expect(screen.getByTestId('shown')).toHaveTextContent('r-2 o-7');
  });

  it('without an order id, opens the status screen on that car with no order id (edge — #22)', async () => {
    const app = open('/book');
    await app;

    await tap({ rideId: 'r-2' });

    expect(app.getPathname()).toBe('/book/status');
    expect(app.getSearchParams()).toStrictEqual({ rideId: 'r-2' });
  });

  it('about another car of the order in front, shows that car in place (edge)', async () => {
    await open('/book/status?rideId=r-1&orderId=o-7');

    await tap({ rideId: 'r-2', orderId: 'o-7' });

    expect(screen.getByTestId('shown')).toHaveTextContent('r-2 o-7');
    // A second copy on the stack would speak the whole screen again.
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('about another order than the one in front, leaves that one under it (edge)', async () => {
    await open('/book/status?rideId=r-1&orderId=o-7');
    await act(async () => router.push('/book/status?rideId=r-4&orderId=o-8'));

    await tap({ rideId: 'r-1', orderId: 'o-7' });
    expect(screen.getByTestId('shown')).toHaveTextContent('r-1 o-7');

    mounted.mockClear();
    await act(async () => router.back());
    expect(screen.getByTestId('shown')).toHaveTextContent('r-4 o-8');
    expect(mounted).not.toHaveBeenCalled();
  });
});
