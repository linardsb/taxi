import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { DriverApprovalNotice, DriverApprovalStatus } from '@taxi/shared';
import { AccessibilityInfo } from 'react-native';
import { ApiError, type RequestOptions } from '@/features/auth';
import { MeProvider } from '@/features/onboarding';
import { HomeScreen } from './home-screen';
import { PresenceProvider } from './use-presence';

/**
 * What home SPEAKS when going online is refused, with the real `MeProvider`
 * and `PresenceProvider`: a banner speaks when it mounts, so only the real
 * sequence (refusal, re-read, notice) shows a remount. `home-screen.test.tsx`
 * owns what each state renders.
 */
const DRIVER_ID = 'd0000000-0000-4000-8000-000000000001';
const REFUSAL = 'Jūsu profils pašlaik nav apstiprināts darbam.';
const NOTICE =
  'Jūsu profils ir apturēts.\nIemesls: Dokumentiem beidzies termiņš';
/** The go-online chain is several async effects; a slow CI worker needs room. */
const SETTLE = { timeout: 10_000 };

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

const mockRuntime = {
  queue: {
    count: () => Promise.resolve(0),
    dropOlderThan: () => Promise.resolve(0),
  },
  setSocket: jest.fn(),
  subscribe: () => () => undefined,
};
jest.mock('@/features/location', () => ({
  MAX_REPLAY_AGE_MS: 3_600_000,
  ensureLocationPermissions: () => Promise.resolve('granted'),
  getLocationRuntime: () => mockRuntime,
  isStreaming: () => Promise.resolve(false),
  stopStreaming: () => Promise.resolve(),
}));
jest.mock('./intent-store', () => ({
  readIntent: () => Promise.resolve('offline'),
  readMarkedOfflineAt: () => Promise.resolve(null),
  writeIntent: () => Promise.resolve(),
  writeMarkedOfflineAt: () => Promise.resolve(),
}));

jest.mock('./use-earnings', () => ({
  useEarnings: () => ({ earnings: null, status: 'error', refresh: jest.fn() }),
}));
jest.mock('@/features/offers', () => {
  const actual =
    jest.requireActual<typeof import('@/features/offers')>('@/features/offers');
  return {
    ...actual,
    useOffers: () => ({
      state: actual.initialOffers,
      dismissBanner: jest.fn(),
    }),
  };
});

/** `GET /drivers/me` as the api sends it, for a driver with a vehicle. */
const meIs = (
  approvalStatus: DriverApprovalStatus,
  approval: DriverApprovalNotice | null,
) => ({
  profile: { userId: DRIVER_ID, approvalStatus },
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
  activeRideId: null,
  licence: null,
  approval,
});

/** The host scroll view's `scrollEnabled`, one entry per scroll view. */
const scrollEnabled = () =>
  screen.container
    .queryAll((node) => node.type === 'RCTScrollView')
    .map((node) => node.props.scrollEnabled as unknown);

describe('HomeScreen — what a refused go-online speaks', () => {
  let announce: jest.SpyInstance;
  beforeEach(() => {
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
  });
  afterEach(() => announce.mockRestore());

  it('T24 (#322): a refused go-online is spoken once, though the decision notice arrives after it (expected)', async () => {
    let release!: (me: object) => void;
    const reads = [
      meIs('approved', null),
      new Promise<object>((resolve) => (release = resolve)),
    ];
    const calls: string[] = [];
    mockRequest.mockImplementation(
      async (method: string, path: string, opts?: RequestOptions<unknown>) => {
        const { status } = (opts?.body ?? {}) as { status?: string };
        calls.push([method, path, status].filter(Boolean).join(' '));
        if (method === 'PUT') throw new ApiError(409, 'driver_not_approved');
        return opts?.schema?.parse(await reads.shift());
      },
    );
    const spoken = (text: string) =>
      announce.mock.calls.filter(([said]) => said === text);

    await render(
      <MeProvider>
        <PresenceProvider>
          <HomeScreen />
        </PresenceProvider>
      </MeProvider>,
    );
    // The first read is in: no notice now means "approved", not "loading".
    await screen.findByText('AB-1234', { exact: false });

    await fireEvent.press(screen.getByTestId('toggle'));
    // The re-read is held: the refusal is up and spoken, the notice is not.
    await screen.findByText(REFUSAL, {}, SETTLE);
    await waitFor(
      () =>
        expect(calls).toEqual([
          'GET /drivers/me',
          'PUT /drivers/me/status online',
          'GET /drivers/me',
        ]),
      SETTLE,
    );
    expect(screen.queryByTestId('approval-notice')).toBeNull();
    expect(spoken(REFUSAL)).toHaveLength(1);
    const before = scrollEnabled();

    await act(async () =>
      release(
        meIs('suspended', {
          reason: { code: 'suspend_documents_expired', text: null },
          reviewRequested: false,
        }),
      ),
    );
    await screen.findByText(NOTICE, {}, SETTLE);

    expect(screen.getByText(REFUSAL)).toBeTruthy();
    expect(spoken(REFUSAL)).toHaveLength(1);
    expect(spoken(NOTICE)).toHaveLength(1);
    // After the speech, so a remount fails there and not here.
    expect([before, scrollEnabled()]).toEqual([[false], [true]]);
    expect(calls).toHaveLength(3);
  });
});
