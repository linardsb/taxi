import { act, renderHook } from '@testing-library/react-native';
import type { RideStatus, TrackingView } from '@taxi/shared';
import { AppState, type AppStateStatus } from 'react-native';
import { ApiError } from '@/features/auth';
import { TRACKING_POLL_MS, useLiveTracking } from './use-live-tracking';

const mockRequest = jest.fn();
/** One object, as the real provider's memoized value: see `use-ride-status.test.tsx`. */
const mockSessionContext = { api: { request: mockRequest } };
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSessionContext,
}));

const TOKEN = 'AAAAAAAAAAAAAAAA';
const AT = '2026-12-31T10:15:00.000Z';
const PLATE = 'AB1234';

const view = (over: Partial<TrackingView> = {}): TrackingView => ({
  state: 'arriving',
  card: {
    trip: null,
    rates: {
      baseCents: 200,
      perKmCents: 80,
      perMinuteCents: 15,
      minimumFareCents: 350,
    },
    complaintsEmail: 'sudzibas@example.invalid',
    assigned: {
      carrierName: 'Saktas SIA',
      carrierRegisterNumber: '40001234567',
      driverName: 'Jānis',
      driverPhotoUrl: null,
      driverRegisterNumber: 'TR-123456',
      plate: PLATE,
    },
  },
  position: { lat: 56.95, lng: 24.11, at: AT },
  etaMinutes: 4,
  dispatchPhone: '+37126123456',
  updatedAt: '2026-12-31T10:15:05.000Z',
  ...over,
});

/** A read the test answers when it chooses. */
function held<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

interface Props {
  token: string | null;
  status: RideStatus | null;
  revision: number;
  plate: string | null;
}
const BASE: Props = {
  token: TOKEN,
  status: 'arriving',
  revision: 1,
  plate: PLATE,
};
const open = (props: Partial<Props> = {}) =>
  renderHook(
    (p: Props) => useLiveTracking(p.token, p.status, p.revision, p.plate),
    { initialProps: { ...BASE, ...props } },
  );
const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
const reads = () => mockRequest.mock.calls.length;

describe('useLiveTracking (#17)', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    mockRequest.mockImplementation(() => Promise.resolve(view()));
    jest.useFakeTimers({
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
    });
  });
  afterEach(() => jest.useRealTimers());

  it('T1 reads the ETA and the position time at once, then every 5 s (expected)', async () => {
    const { result } = await open();
    await advance(0);

    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      `/track/${TOKEN}`,
      expect.anything(),
    );
    expect(result.current).toEqual({
      etaMinutes: 4,
      positionAt: AT,
      leg: 'pickup',
    });
    await advance(4_999);
    expect(reads()).toBe(1);
    await advance(1);
    expect(reads()).toBe(2);
  });

  it('T2 counts to the destination once the ride has started (expected)', async () => {
    mockRequest.mockImplementation(() =>
      Promise.resolve(view({ state: 'in_progress', etaMinutes: 7 })),
    );
    const { result } = await open({ status: 'in_progress' });
    await advance(0);

    expect(result.current).toEqual({
      etaMinutes: 7,
      positionAt: AT,
      leg: 'destination',
    });
  });

  it.each<[RideStatus, string | null]>([
    ['arrived', TOKEN],
    ['requested', TOKEN],
    ['completed', TOKEN],
    ['arriving', null],
  ])('T3 reads nothing at %s with token %s (edge)', async (status, token) => {
    const { result } = await open({ status, token });
    await advance(20_000);

    expect(result.current).toBeNull();
    expect(reads()).toBe(0);
  });

  it('T4 drops the view when the revision moves, and reads again at once (edge)', async () => {
    const { result, rerender } = await open();
    await advance(0);
    expect(result.current).not.toBeNull();

    const next = held<TrackingView>();
    mockRequest.mockImplementation(() => next.promise);
    await rerender({ ...BASE, revision: 2 });

    expect(result.current).toBeNull();
    expect(reads()).toBe(2);
    await act(async () => next.resolve(view({ etaMinutes: 3 })));
    expect(result.current?.etaMinutes).toBe(3);
  });

  it.each([410, 404])(
    'T5 stops for good after a %i, and shows nothing (failure)',
    async (status) => {
      mockRequest.mockImplementation(() =>
        Promise.reject(new ApiError(status, 'not_found')),
      );
      const { result } = await open();
      await advance(20_000);

      expect(result.current).toBeNull();
      expect(reads()).toBe(1);
    },
  );

  it.each<[number | undefined, number]>([
    [30, 30_000],
    [undefined, 60_000],
    [90, 60_000],
    [0, 60_000],
  ])(
    'T6 after a 429 asking %s s, waits %i ms, through a revision change (failure)',
    async (retryAfterSeconds, wait) => {
      mockRequest.mockImplementationOnce(() =>
        Promise.reject(new ApiError(429, 'rate_limited', retryAfterSeconds)),
      );
      const { rerender } = await open();
      await advance(10_000);
      await rerender({ ...BASE, revision: 2 });
      expect(reads()).toBe(1);

      await advance(wait - 10_000 - 1);
      expect(reads()).toBe(1);
      await advance(1);
      expect(reads()).toBe(2);
    },
  );

  /** Opens with a read that is refused only after the revision has moved. */
  const refusedAfterRevisionChange = async (error: ApiError) => {
    let refuse!: (e: unknown) => void;
    mockRequest.mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = reject)),
    );
    const hook = await open();
    await advance(1_000);
    await hook.rerender({ ...BASE, revision: 2 });
    await act(async () => refuse(error));
    return hook;
  };

  it('T6b holds off for a 429 that answers after a revision change (failure)', async () => {
    await refusedAfterRevisionChange(new ApiError(429, 'rate_limited', 30));

    // Refused at 1 s, so the wait ends at 31 s, on the 5 s tick from 1 s.
    await advance(29_999);
    expect(reads()).toBe(1);
    await advance(1);
    expect(reads()).toBe(2);
  });

  it.each([410, 404])(
    'T5b stops for a %i that answers after a revision change (failure)',
    async (status) => {
      const { result } = await refusedAfterRevisionChange(
        new ApiError(status, 'not_found'),
      );

      await advance(20_000);
      expect(reads()).toBe(1);
      expect(result.current).toBeNull();
    },
  );

  it('T7 keeps the view it holds while offline (failure)', async () => {
    const { result } = await open();
    await advance(0);

    mockRequest.mockImplementation(() =>
      Promise.reject(new ApiError(0, 'offline')),
    );
    await advance(TRACKING_POLL_MS);

    expect(reads()).toBe(2);
    expect(result.current).toEqual({
      etaMinutes: 4,
      positionAt: AT,
      leg: 'pickup',
    });
  });

  it('T8 never sends a second read while one is in flight, a revision change included (edge)', async () => {
    mockRequest.mockImplementation(() => new Promise(() => {}));
    const { rerender } = await open();
    await advance(10_000);
    await rerender({ ...BASE, revision: 2 });
    await advance(10_000);

    expect(reads()).toBe(1);
  });

  it.each<[string, Partial<TrackingView>]>([
    ['position', { position: null }],
    ['ETA', { etaMinutes: null }],
  ])('T8b shows nothing for a view with no %s (edge)', async (_, over) => {
    mockRequest.mockImplementation(() => Promise.resolve(view(over)));
    const { result } = await open();
    await advance(0);

    expect(reads()).toBe(1);
    expect(result.current).toBeNull();
  });

  it.each<TrackingView['state']>(['arrived', 'completed'])(
    'T12 shows nothing once the view says %s, while the app still says arriving (edge)',
    async (state) => {
      mockRequest.mockImplementation(() => Promise.resolve(view({ state })));
      const { result } = await open();
      await advance(0);

      expect(reads()).toBe(1);
      expect(result.current).toBeNull();
    },
  );

  it.each<[string, string | null]>([
    ['another driver', 'CD5678'],
    ['no plate', null],
  ])(
    'T13 shows nothing beside %s on the trip card (edge — a car swap)',
    async (_, plate) => {
      const { result } = await open({ plate });
      await advance(0);

      expect(reads()).toBe(1);
      expect(result.current).toBeNull();
    },
  );

  describe('while the app is in the background', () => {
    const initial = AppState.currentState;
    let addListener: jest.SpyInstance;
    beforeEach(() => {
      AppState.currentState = 'active';
      // Not restored: the preset's listener is a mock already, and restoring it
      // would take away the `remove` it returns.
      addListener = jest
        .spyOn(AppState, 'addEventListener')
        .mockReturnValue({ remove: jest.fn() } as never);
    });
    afterEach(() => {
      AppState.currentState = initial;
    });

    const appGoes = (next: AppStateStatus) => {
      const handler = (
        addListener.mock.calls as [string, (next: AppStateStatus) => void][]
      )
        .filter(([type]) => type === 'change')
        .at(-1)![1];
      // React Native's own order: the state is set, then the listeners run.
      return act(async () => {
        AppState.currentState = next;
        handler(next);
      });
    };

    it('drops the view and reads nothing, a revision change included (expected)', async () => {
      const { result, rerender } = await open();
      await advance(0);
      expect(result.current?.etaMinutes).toBe(4);

      await appGoes('background');
      // Before the revision moves, which would drop the view on its own.
      expect(result.current).toBeNull();
      await advance(10_000);
      await rerender({ ...BASE, revision: 2 });
      await advance(10_000);

      expect(result.current).toBeNull();
      expect(reads()).toBe(1);
    });

    it('reads at once on return, without the old view, then every 5 s (expected)', async () => {
      const { result } = await open();
      // Away at 1 s, back at 21 s: off the first timer's 5 s ticks.
      await advance(1_000);
      expect(result.current?.etaMinutes).toBe(4);
      await appGoes('background');
      await advance(20_000);
      const next = held<TrackingView>();
      mockRequest.mockImplementation(() => next.promise);

      await appGoes('active');
      expect(reads()).toBe(2);
      expect(result.current).toBeNull();
      await act(async () => next.resolve(view({ etaMinutes: 3 })));
      expect(result.current?.etaMinutes).toBe(3);

      await advance(4_999);
      expect(reads()).toBe(2);
      await advance(1);
      expect(reads()).toBe(3);
    });

    it('goes on through `inactive`, with the view kept (edge)', async () => {
      const { result } = await open();
      await advance(1_000);

      await appGoes('inactive');
      expect(result.current?.etaMinutes).toBe(4);
      await advance(3_999);
      expect(reads()).toBe(1);
      await advance(1);
      expect(reads()).toBe(2);
      expect(result.current?.etaMinutes).toBe(4);
    });

    it("keeps a 429's wait over the background (failure)", async () => {
      mockRequest.mockImplementationOnce(() =>
        Promise.reject(new ApiError(429, 'rate_limited', 30)),
      );
      await open();
      await advance(1_000);
      await appGoes('background');
      await advance(9_000);
      await appGoes('active');

      await advance(19_999);
      expect(reads()).toBe(1);
      await advance(1);
      expect(reads()).toBe(2);
    });

    it('mounted there, reads nothing until the app is in front (edge)', async () => {
      AppState.currentState = 'background';
      await open();
      await advance(20_000);
      expect(reads()).toBe(0);

      await appGoes('active');
      expect(reads()).toBe(1);
    });
  });
});
