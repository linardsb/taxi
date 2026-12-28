import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { act, renderRouter } from 'expo-router/testing-library';
import { AppState } from 'react-native';
import { PushRegistrar } from './push-registrar';

/**
 * Which ride pushes an OPEN app shows (#326). On the REAL router: the rule is
 * about the screen in front of the rider, and a stubbed path would only prove
 * what the stub says. `jest.setup.ts` fakes `expo-router` for everyone else.
 */
jest.mock('expo-router', () => jest.requireActual('expo-router'));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: () => ({ remove: jest.fn() }),
  getLastNotificationResponseAsync: () => Promise.resolve(null),
}));

jest.mock('@/features/auth', () => ({
  useSession: () => ({
    state: { status: 'signedOut' },
    api: { request: jest.fn() },
    onBeforeSignOut: () => () => undefined,
  }),
}));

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
      'book/status': () => null,
    },
    { initialUrl },
  );

const receive = (kind: string) =>
  jest
    .mocked(Notifications.setNotificationHandler)
    .mock.calls.at(-1)![0]!
    .handleNotification({
      request: { content: { data: { kind, rideId: 'r-1' } } },
    } as unknown as Notifications.Notification);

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

describe.each(['ride_arrived', 'ride_cancelled_by_driver'])(
  'a %s push while the app is open (#326)',
  (kind) => {
    beforeEach(() => {
      AppState.currentState = 'active';
    });

    it.each([
      ['/book', 'where a relaunched app opens (expected)'],
      ['/book?rideId=r-1', 'whatever its params say (edge)'],
      ['/book/status?rideId=r-2', "on another ride's status (edge)"],
    ])('is shown at %s, %s', async (url) => {
      await open(url);

      expect(await receive(kind)).toMatchObject(SHOWN);
    });

    it("is hidden only while its own ride's status is in front (edge)", async () => {
      await open('/book');

      await act(async () => router.navigate('/book/status?rideId=r-1'));
      expect(await receive(kind)).toMatchObject(HIDDEN);

      await act(async () => router.replace('/book'));
      expect(await receive(kind)).toMatchObject(SHOWN);
    });
  },
);
