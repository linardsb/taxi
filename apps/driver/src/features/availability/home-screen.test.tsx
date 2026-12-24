import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { usePathname } from 'expo-router';
import { AccessibilityInfo } from 'react-native';
import {
  driverMeSchema,
  formatMessage,
  type DriverApprovalStatus,
} from '@taxi/shared';
import type { MeContextValue } from '@/features/onboarding';
import { NO_EARNINGS } from './earnings-body';
import { HomeScreen } from './home-screen';
import { initialPresence, type PresenceState } from './presence-state';

const DRIVER_ID = 'd0000000-0000-4000-8000-000000000001';
/** `driver_not_approved` in the banners: true whatever the status (#322). */
const NOT_APPROVED = 'Jūsu profils pašlaik nav apstiprināts darbam.';
const AWAITING = 'Jūsu profils vēl gaida apstiprinājumu. Mēs sazināsimies.';

const mockToggle = jest.fn();
let mockPresence: PresenceState = initialPresence;
jest.mock('./use-presence', () => ({
  usePresence: () => ({
    state: mockPresence,
    nowMs: 1_800_000_000_000,
    toggle: mockToggle,
    dismissBanner: jest.fn(),
    batteryPrompt: jest.fn(),
  }),
}));

let mockEarningsStatus: 'loading' | 'ready' | 'error' = 'ready';
jest.mock('./use-earnings', () => ({
  useEarnings: () => ({
    earnings:
      mockEarningsStatus === 'ready'
        ? {
            day: '2026-08-31',
            timezone: 'Europe/Riga',
            earnedCents: 8420,
            rideCount: 7,
          }
        : null,
    status: mockEarningsStatus,
    refresh: jest.fn(),
  }),
}));

/** `useMe`'s value for a driver of this status: the decision notice reads it (#322). */
const meFor = (approvalStatus: DriverApprovalStatus): MeContextValue => ({
  me: driverMeSchema.parse({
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
    approval:
      approvalStatus === 'suspended' || approvalStatus === 'rejected'
        ? {
            reason: {
              code:
                approvalStatus === 'suspended'
                  ? 'suspend_documents_expired'
                  : 'reject_documents_missing',
              text: null,
            },
            reviewRequested: false,
          }
        : null,
  }),
  status: 'ready',
  errorCode: null,
  refetch: jest.fn(),
  patchProfile: jest.fn(),
  createVehicle: jest.fn(),
  updateVehicle: jest.fn(),
  requestReview: jest.fn(),
});
let mockMe: MeContextValue;
jest.mock('@/features/onboarding', () => ({ useMe: () => mockMe }));

const mockSignOut = jest.fn();
jest.mock('@/features/auth', () => ({
  useSession: () => ({ signOut: mockSignOut, api: { request: jest.fn() } }),
  ApiError: class extends Error {},
}));

// The offers slice's provider is replaced by a controllable value; its VIEWS
// (`QueuePosition`, `offerBannerFor`) stay real, so what home renders is what
// ships (#15).
let mockOffers: import('@/features/offers').OfferState = {
  phase: 'idle',
  pending: null,
  remainingMs: 0,
  banner: null,
  errorCode: null,
  speedMps: null,
  queue: null,
  answeredOfferIds: [],
};
const mockDismissOffer = jest.fn();
jest.mock('@/features/offers', () => ({
  ...jest.requireActual<typeof import('@/features/offers')>(
    '@/features/offers',
  ),
  useOffers: () => ({
    state: mockOffers,
    latest: null,
    accept: jest.fn(),
    decline: jest.fn(),
    dismissBanner: mockDismissOffer,
    receive: jest.fn(),
  }),
}));

const t = (
  key: Parameters<typeof formatMessage>[1],
  params?: Record<string, string | number>,
) => formatMessage('lv', key, params);

describe('HomeScreen', () => {
  let announce: jest.SpyInstance;
  beforeEach(() => {
    mockToggle.mockReset();
    mockDismissOffer.mockReset();
    mockPresence = initialPresence;
    mockMe = meFor('approved');
    mockEarningsStatus = 'ready';
    mockOffers = { ...mockOffers, banner: null, errorCode: null, queue: null };
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
  });
  afterEach(() => {
    announce.mockRestore();
    jest.mocked(usePathname).mockReturnValue('/home');
  });

  it('renders the LV catalog copy and the toggle dispatches (expected)', async () => {
    await render(<HomeScreen />);

    expect(screen.getByText(t('driver.home.status_offline'))).toBeTruthy();
    expect(
      screen.getByText(t('driver.home.today', { amount: '€84.20', rides: 7 })),
    ).toBeTruthy();
    expect(
      screen.getByText(t('driver.home.vehicle', { plate: 'AB-1234' })),
    ).toBeTruthy();

    const switchEl = screen.getByRole('switch', {
      name: t('driver.home.go_online'),
    });
    expect(switchEl).not.toBeChecked();
    await fireEvent.press(switchEl);
    expect(mockToggle).toHaveBeenCalledTimes(1);
  });

  it("shows the marked-offline banner with the server's time, and its button dispatches too (edge)", async () => {
    mockPresence = {
      ...initialPresence,
      banner: { kind: 'marked_offline', at: '2026-08-31T09:05:00.000Z' },
    };
    await render(<HomeScreen />);

    const at = new Date('2026-08-31T09:05:00.000Z');
    const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    expect(
      screen.getByText(t('driver.home.marked_offline', { time: hhmm })),
    ).toBeTruthy();

    await fireEvent.press(
      screen.getByRole('button', { name: t('driver.home.go_online') }),
    );
    expect(mockToggle).toHaveBeenCalledTimes(1);
  });

  it('renders the ride-scoped banner with no way to dismiss it — the reducer is its only exit (edge — review F1)', async () => {
    mockPresence = {
      ...initialPresence,
      intent: 'online',
      server: 'online',
      streaming: true,
      banner: { kind: 'driver_on_ride' },
    };
    await render(<HomeScreen />);

    expect(screen.getByTestId('banner')).toHaveTextContent(
      t('driver.error.driver_on_ride'),
    );
    // No action and no secondary: `banner_dismissed` has no UI route from
    // this kind, so `server_offline` clearing it is the only way out. Scoped
    // to the banner and label-agnostic — an `action` renders a button under a
    // different label, which a name-matched query misses (review R5).
    expect(
      within(screen.getByTestId('banner')).queryAllByRole('button'),
    ).toHaveLength(0);
    // The toggle stays ON — the tap cost a banner and nothing else.
    expect(
      screen.getByRole('switch', { name: t('driver.home.go_offline') }),
    ).toBeChecked();
  });

  it('renders the awaiting-approval banner in LV (#20, expected)', async () => {
    // Since #322 the notice says it, and the refusal banner only that the
    // profile is not approved.
    mockMe = meFor('pending');
    mockPresence = {
      ...initialPresence,
      banner: { kind: 'driver_not_approved' },
    };
    await render(<HomeScreen />);

    expect(screen.getByTestId('approval-notice')).toHaveTextContent(AWAITING);
    expect(screen.getByTestId('banner')).toHaveTextContent(NOT_APPROVED);
  });

  it.each([
    ['pending', 1, 'expected'],
    ['suspended', 0, 'edge'],
    ['rejected', 0, 'edge'],
  ] as const)(
    'T17 (#322): going online refused for a %s driver — the awaiting text is on screen %i time(s) (%s)',
    async (approvalStatus, awaiting, _kind) => {
      mockMe = meFor(approvalStatus);
      mockPresence = {
        ...initialPresence,
        banner: { kind: 'driver_not_approved' },
      };
      await render(<HomeScreen />);

      expect(screen.getByTestId('banner')).toHaveTextContent(NOT_APPROVED);
      // The whole screen, then the notice alone: every match is in the notice.
      expect(screen.queryAllByText(/gaida apstiprinājumu/)).toHaveLength(
        awaiting,
      );
      expect(
        within(screen.getByTestId('approval-notice')).queryAllByText(
          /gaida apstiprinājumu/,
        ),
      ).toHaveLength(awaiting);
    },
  );

  it('T18 (#322): an accept refused with driver_not_approved says not approved, never awaiting (failure)', async () => {
    mockMe = meFor('suspended');
    mockOffers = {
      ...mockOffers,
      banner: 'error',
      errorCode: 'driver_not_approved',
    };
    await render(<HomeScreen />);

    const banner = within(screen.getByTestId('offer-banner'));
    expect(banner.getByText(NOT_APPROVED)).toBeTruthy();
    expect(banner.queryByText(/gaida apstiprinājumu/)).toBeNull();
  });

  it('licence gate T14 (#319): renders the licence_invalid banner from the catalog (failure)', async () => {
    mockPresence = {
      ...initialPresence,
      banner: { kind: 'licence_invalid' },
    };
    await render(<HomeScreen />);

    expect(screen.getByTestId('banner')).toHaveTextContent(
      t('driver.error.licence_invalid'),
    );
  });

  it('renders a dash when earnings fail, with the toggle unaffected, and the pill while online (failure)', async () => {
    mockEarningsStatus = 'error';
    mockPresence = {
      ...initialPresence,
      intent: 'online',
      server: 'online',
      lastAckAt: 1_800_000_000_000 - 3_000,
      lastFixAt: 1_800_000_000_000 - 3_000,
      queued: 2,
    };
    await render(<HomeScreen />);

    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByTestId('pill')).toHaveTextContent(
      t('driver.home.pill_live'),
    );
    expect(screen.getByTestId('diagnostics')).toHaveTextContent(
      t('driver.home.queued', { count: 2 }),
      { exact: false },
    );
    expect(
      screen.getByRole('switch', { name: t('driver.home.go_offline') }),
    ).toBeChecked();
  });

  it('does not announce a new rank while another screen is on top (#279, edge)', async () => {
    const queue = (position: number) => ({
      driverId: 'd0000000-0000-4000-8000-000000000001',
      geozoneId: '00000000-0000-4000-8000-000000000102',
      geozoneSlug: 'rix',
      position,
      size: 5,
      at: '2026-09-04T10:00:00.000Z',
    });
    const rank = (position: number) =>
      t('driver.queue.position', { position, size: 5, zone: 'rix' });
    mockOffers = { ...mockOffers, queue: queue(1) };
    const view = await render(<HomeScreen />);

    // Home stays mounted beneath the ride; an on-ride driver stays queued.
    jest.mocked(usePathname).mockReturnValue('/active-ride');
    mockOffers = { ...mockOffers, queue: queue(2) };
    await view.rerender(<HomeScreen />);
    expect(announce).not.toHaveBeenCalledWith(rank(2));

    jest.mocked(usePathname).mockReturnValue('/home');
    mockOffers = { ...mockOffers, queue: queue(3) };
    await view.rerender(<HomeScreen />);
    expect(announce).toHaveBeenCalledWith(rank(3));
  });

  it('shows the queue position under the toggle and links the today card to earnings (#15, expected)', async () => {
    mockOffers = {
      ...mockOffers,
      queue: {
        driverId: 'd0000000-0000-4000-8000-000000000001',
        geozoneId: '00000000-0000-4000-8000-000000000102',
        geozoneSlug: 'rix',
        position: 2,
        size: 5,
        at: '2026-09-04T10:00:00.000Z',
      },
    };
    await render(<HomeScreen />);

    expect(screen.getByTestId('queue-position')).toHaveTextContent(
      t('driver.queue.position', { position: 2, size: 5, zone: 'rix' }),
    );
    // F4: the link is a grouping `Pressable`, which collapses its subtree into
    // one node — so a static `accessibilityLabel` REPLACED the card's text and
    // the day's earnings were absent from the audio channel entirely. The
    // accessible name has to carry the number a sighted driver reads, which is
    // why the amount stays inside this assertion even though F20 has since
    // composed the label rather than leaving it to the collapse.
    const link = screen.getByRole('button', {
      name: `${t('driver.action.earnings')}. ${t('driver.home.today', {
        amount: '€84.20',
        rides: 7,
      })}`,
    });
    expect(link).toBeTruthy();
    await fireEvent.press(link);
    const router = jest
      .requireMock<{ useRouter: () => { push: jest.Mock } }>('expo-router')
      .useRouter();
    expect(router.push).toHaveBeenCalledWith('/earnings');
  });

  it('names the earnings link while the card is still a spinner (#15, edge — F20)', async () => {
    // The load window on EVERY cold launch: `body === null` renders an
    // `ActivityIndicator` and no text, so relying on the collapsed child text
    // alone left the control with no accessible name at all — WCAG 4.1.2, and
    // a blank row in the rotor. The composed label falls back to the action.
    mockEarningsStatus = 'loading';
    await render(<HomeScreen />);

    expect(
      screen.getByRole('button', { name: t('driver.action.earnings') }),
    ).toBeTruthy();
    expect(screen.queryByTestId('earnings-link')).toBeTruthy();
  });

  it('names the earnings link when the first load failed (#15, failure — F20)', async () => {
    // «—» is punctuation, not a name: on its own it was the whole accessible
    // name, so the action word has to lead here too.
    mockEarningsStatus = 'error';
    await render(<HomeScreen />);

    expect(
      screen.getByRole('button', {
        name: `${t('driver.action.earnings')}. ${NO_EARNINGS}`,
      }),
    ).toBeTruthy();
  });

  it('renders the offers banner beside the presence one, and its dismiss reaches the offers slice (#15, edge)', async () => {
    mockOffers = { ...mockOffers, banner: 'error', errorCode: 'offline' };
    await render(<HomeScreen />);

    expect(
      within(screen.getByTestId('offer-banner')).getByText(
        t('driver.error.offline'),
      ),
    ).toBeTruthy();
    await fireEvent.press(
      within(screen.getByTestId('offer-banner')).getByRole('button', {
        name: t('driver.action.done'),
      }),
    );
    expect(mockDismissOffer).toHaveBeenCalledTimes(1);
    // No queue line without an event.
    expect(screen.queryByTestId('queue-position')).toBeNull();
  });
});
