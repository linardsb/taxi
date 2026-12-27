import {
  formatMessage,
  type AuthSession,
  type CarrierDriver,
  type CarrierTrip,
  type CarrierTripPage,
} from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CarrierTrips, defaultRange } from './carrier-trips';

// ONE router object, as Next's is: the load effect depends on it.
const { router, replace } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, push: vi.fn() } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const lv = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

const SESSION_KEY = 'taxi.console.session';

const carrierSession: AuthSession = {
  accessToken: 'token-carrier',
  expiresAt: '2099-01-01T00:00:00.000Z',
  user: {
    id: '99999999-8888-4777-8666-555555555555',
    phone: '+37129999010',
    role: 'carrier',
    language: 'lv',
    createdAt: '2026-08-01T00:00:00.000Z',
  },
};

const anna: CarrierDriver = {
  userId: 'd0000000-0000-4000-8000-000000000001',
  displayName: 'Anna Liepa',
  phone: '+37120000001',
  approvalStatus: 'approved',
  registerNumber: 'TR-000001',
  notice: null,
};

const trip = (n: number, over: Partial<CarrierTrip> = {}): CarrierTrip => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  day: '2026-03-20',
  time: `1${n}:00`,
  status: 'provided',
  reasonCode: null,
  pickupArea: 'Rīgas centrs',
  fareCents: 1250,
  driverId: anna.userId,
  driverName: anna.displayName,
  ...over,
});

const page = (
  trips: CarrierTrip[],
  nextBefore: string | null = null,
): CarrierTripPage => ({ trips, nextBefore });

/** A response as `adminFetch` and `adminFetchBlob` read it. */
const answer = (status: number, body?: unknown) => {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
    blob: async () => new Blob([text], { type: 'text/csv' }),
  } as Response;
};

type Handler = (url: URL) => Promise<Response>;

/**
 * Routes `fetch` by path, since two loads start on mount. `trips` answers the
 * list, `exportCsv` the file; drivers answer `[anna]` unless overridden.
 */
function serve(handlers: {
  trips: Handler;
  drivers?: Handler;
  exportCsv?: Handler;
}) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://api.test');
    if (url.pathname.endsWith('/carrier/drivers'))
      return (handlers.drivers ?? (async () => answer(200, [anna])))(url);
    if (url.pathname.endsWith('/carrier/trips/export'))
      return (handlers.exportCsv ?? (async () => answer(200, 'id')))(url);
    if (url.pathname.endsWith('/carrier/trips')) return handlers.trips(url);
    throw new Error(`unexpected fetch ${url.href}`);
  });
}

const urlsTo = (path: string) =>
  vi
    .mocked(fetch)
    .mock.calls.map(([input]) => new URL(String(input), 'http://api.test'))
    .filter((url) => url.pathname.endsWith(path));

const tripUrls = () => urlsTo('/carrier/trips');
const exportUrls = () => urlsTo('/carrier/trips/export');

const never = () => new Promise<Response>(() => {});

const rowCount = () =>
  screen.queryByRole('table') === null
    ? 0
    : within(screen.getByRole('table')).getAllByRole('row').length - 1;

const fromInput = () => screen.getByLabelText(lv('carrier.trips.from'));
const toInput = () => screen.getByLabelText(lv('carrier.trips.to'));
const driverSelect = () => screen.getByLabelText(lv('carrier.trips.driver'));
const applyButton = () =>
  screen.getByRole('button', { name: lv('carrier.trips.apply') });
const exportButton = () =>
  screen.getByRole('button', { name: lv('carrier.trips.export') });
/** The same button while its export runs: its visible label says so. */
const exportingButton = () =>
  screen.getByRole('button', { name: lv('carrier.trips.exporting') });

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(carrierSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('CarrierTrips', () => {
  it('T36: shows the loading status while GET /carrier/trips is pending (edge)', async () => {
    serve({ trips: never });

    render(<CarrierTrips />);

    expect(screen.getByRole('status')).toHaveTextContent(lv('console.loading'));
    await vi.waitFor(() => expect(tripUrls()).toHaveLength(1));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('T37: says there are no trips for an empty page (edge)', async () => {
    serve({ trips: async () => answer(200, page([])) });

    render(<CarrierTrips />);

    expect(
      await screen.findByText(lv('carrier.trips.empty')),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(
      screen.queryByRole('button', { name: lv('carrier.trips.more') }),
    ).toBeNull();
  });

  it('T38a: shows an alert on a 500 and the retry button loads again (failure)', async () => {
    const trips = vi
      .fn<Handler>()
      .mockResolvedValueOnce(answer(500))
      .mockResolvedValueOnce(answer(200, page([trip(1)])));
    serve({ trips });

    render(<CarrierTrips />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.trips.load_failed'),
    );
    fireEvent.click(
      screen.getByRole('button', { name: lv('admin.action.retry') }),
    );

    expect(await screen.findByText('Anna Liepa')).toBeInTheDocument();
    expect(tripUrls()).toHaveLength(2);
    expect(tripUrls()[1]!.search).toBe(tripUrls()[0]!.search);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('T38b: leaves only «Visi šoferi» when the drivers fail to load (failure)', async () => {
    serve({
      trips: async () => answer(200, page([])),
      drivers: async () => answer(500),
    });

    render(<CarrierTrips />);

    await screen.findByText(lv('carrier.trips.empty'));
    const options = within(driverSelect()).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      lv('carrier.trips.all_drivers'),
    ]);
    // The list reports its own errors; a failed driver load raises none.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('T39: says offline when the fetch itself rejects (failure)', async () => {
    serve({
      trips: async () => {
        throw new TypeError('Failed to fetch');
      },
    });

    render(<CarrierTrips />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(screen.queryByText(lv('carrier.trips.load_failed'))).toBeNull();
    expect(
      screen.getByRole('button', { name: lv('admin.action.retry') }),
    ).toBeInTheDocument();
  });

  it('drops the session and goes to /login on a 401 (failure)', async () => {
    serve({ trips: async () => answer(401) });

    render(<CarrierTrips />);

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('T40a: defaultRange is the Rīga date and 29 days before it (expected)', () => {
    expect(defaultRange(new Date('2026-03-30T12:00:00Z'))).toEqual({
      from: '2026-03-01',
      to: '2026-03-30',
    });
    // 22:30 UTC is 01:30 the next day in Rīga (UTC+3 from 29 March).
    // A UTC-date reading would give 2026-03-29 and 2026-02-28.
    expect(defaultRange(new Date('2026-03-29T22:30:00Z'))).toEqual({
      from: '2026-03-01',
      to: '2026-03-30',
    });
    // Across a year end.
    expect(defaultRange(new Date('2026-01-10T12:00:00Z'))).toEqual({
      from: '2025-12-12',
      to: '2026-01-10',
    });
  });

  it('T40b: loads the default range first, then sends the applied driver; no driverId for all drivers (expected)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-30T12:00:00Z'));
    serve({ trips: async () => answer(200, page([trip(1)])) });

    render(<CarrierTrips />);

    await screen.findByText('Anna Liepa');
    const first = tripUrls()[0]!.searchParams;
    expect(Object.fromEntries(first)).toEqual({
      from: '2026-03-01',
      to: '2026-03-30',
    });
    expect(fromInput()).toHaveValue('2026-03-01');
    expect(toInput()).toHaveValue('2026-03-30');

    await screen.findByRole('option', { name: /Anna Liepa/ });
    fireEvent.change(driverSelect(), { target: { value: anna.userId } });
    expect(tripUrls()).toHaveLength(1);
    fireEvent.click(applyButton());

    await vi.waitFor(() => expect(tripUrls()).toHaveLength(2));
    expect(Object.fromEntries(tripUrls()[1]!.searchParams)).toEqual({
      from: '2026-03-01',
      to: '2026-03-30',
      driverId: anna.userId,
    });
  });

  it('T40c: a from after to shows an alert and sends no request (failure)', async () => {
    serve({ trips: async () => answer(200, page([])) });

    render(<CarrierTrips />);
    await screen.findByText(lv('carrier.trips.empty'));
    expect(tripUrls()).toHaveLength(1);

    fireEvent.change(fromInput(), { target: { value: '2026-03-31' } });
    fireEvent.change(toInput(), { target: { value: '2026-03-01' } });
    fireEvent.click(applyButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.trips.invalid_range'),
    );
    expect(fromInput()).toHaveAttribute('aria-invalid', 'true');
    expect(tripUrls()).toHaveLength(1);
  });

  it('T41: [Rādīt vairāk] asks for the next page with before and appends its rows (expected)', async () => {
    const trips = vi
      .fn<Handler>()
      .mockResolvedValueOnce(answer(200, page([trip(1), trip(2)], trip(2).id)))
      .mockResolvedValueOnce(answer(200, page([trip(3)])));
    serve({ trips });

    render(<CarrierTrips />);
    await screen.findByText('11:00');
    expect(rowCount()).toBe(2);

    fireEvent.click(
      screen.getByRole('button', { name: lv('carrier.trips.more') }),
    );

    await screen.findByText('13:00');
    expect(rowCount()).toBe(3);
    const [one, two] = tripUrls();
    expect(one!.searchParams.get('before')).toBeNull();
    expect(two!.searchParams.get('before')).toBe(trip(2).id);
    // The same filters, plus the cursor.
    expect(two!.searchParams.get('from')).toBe(one!.searchParams.get('from'));
    expect(two!.searchParams.get('to')).toBe(one!.searchParams.get('to'));
    expect(
      screen.queryByRole('button', { name: lv('carrier.trips.more') }),
    ).toBeNull();
  });

  it('T45: keeps the focus through [Rādīt vairāk], a failed page and its retry, then moves it to the table (edge)', async () => {
    const answers: ((r: Response) => void)[] = [];
    serve({ trips: () => new Promise((resolve) => answers.push(resolve)) });
    const button = (key: 'carrier.trips.more' | 'admin.action.retry') =>
      screen.findByRole('button', { name: lv(key) });

    render(<CarrierTrips />);
    answers[0]!(answer(200, page([trip(1)], trip(1).id)));
    const more = await button('carrier.trips.more');
    more.focus();

    fireEvent.click(more);
    expect(more).toHaveFocus();
    expect(more).toHaveAttribute('aria-busy', 'true');
    // A browser drops the focus from a button that is disabled; jsdom does not.
    expect(more).toBeEnabled();
    // A second press while the page loads asks for nothing.
    fireEvent.click(more);
    expect(tripUrls()).toHaveLength(2);
    answers[1]!(answer(500));

    const retry = await button('admin.action.retry');
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    expect(retry).toHaveFocus();
    answers[2]!(answer(200, page([trip(2)], trip(2).id)));

    expect(await button('carrier.trips.more')).toHaveFocus();
    fireEvent.click(await button('carrier.trips.more'));
    answers[3]!(answer(200, page([trip(3)])));

    // The last page: the button is gone.
    await screen.findByText('13:00');
    expect(rowCount()).toBe(3);
    // The focus moves in an effect, which may run after the rows are found.
    await vi.waitFor(() => expect(screen.getByRole('table')).toHaveFocus());
  });

  it('T46: leaves the focus alone while [Rādīt vairāk] is still there (edge)', async () => {
    const trips = vi
      .fn<Handler>()
      .mockResolvedValueOnce(answer(200, page([trip(1)], trip(1).id)))
      .mockResolvedValueOnce(answer(200, page([trip(2)], trip(2).id)));
    serve({ trips });

    const { rerender } = render(<CarrierTrips />);
    // Clicked without focus, as a mouse click is in a browser that does not
    // focus a button.
    fireEvent.click(
      await screen.findByRole('button', { name: lv('carrier.trips.more') }),
    );

    await screen.findByText('12:00');
    expect(
      screen.getByRole('button', { name: lv('carrier.trips.more') }),
    ).toHaveAttribute('aria-busy', 'false');
    // React runs a waiting effect before a new render, so a focus move that
    // is still to come happens here, before the assertion.
    rerender(<CarrierTrips />);
    expect(screen.getByRole('table')).not.toHaveFocus();
  });

  it('T47: moves the focus to the heading when a retry finds no trips (edge)', async () => {
    const trips = vi
      .fn<Handler>()
      .mockResolvedValueOnce(answer(500))
      .mockResolvedValueOnce(answer(200, page([])));
    serve({ trips });

    render(<CarrierTrips />);
    const retry = await screen.findByRole('button', {
      name: lv('admin.action.retry'),
    });
    // The first load moved no focus: nobody pressed anything.
    expect(document.body).toHaveFocus();
    retry.focus();
    fireEvent.click(retry);

    await screen.findByText(lv('carrier.trips.empty'));
    await vi.waitFor(() =>
      expect(
        screen.getByRole('heading', { name: lv('carrier.trips.title') }),
      ).toHaveFocus(),
    );
  });

  describe('export', () => {
    let createObjectURL: ReturnType<typeof vi.fn>;
    let revokeObjectURL: ReturnType<typeof vi.fn>;
    const original = {
      create: URL.createObjectURL,
      revoke: URL.revokeObjectURL,
    };

    beforeEach(() => {
      createObjectURL = vi.fn(() => 'blob:trips');
      revokeObjectURL = vi.fn();
      URL.createObjectURL = createObjectURL as typeof URL.createObjectURL;
      URL.revokeObjectURL = revokeObjectURL as typeof URL.revokeObjectURL;
    });

    afterEach(() => {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    });

    it('T42: exports the APPLIED filters with lang=lv, clicks a trips.csv link and revokes its URL (expected)', async () => {
      const clicked: HTMLAnchorElement[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        function (this: HTMLAnchorElement) {
          clicked.push(this);
        },
      );
      let release: (r: Response) => void = () => undefined;
      serve({
        trips: async () => answer(200, page([trip(1)])),
        exportCsv: () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
      });

      render(<CarrierTrips />);
      await screen.findByRole('option', { name: /Anna Liepa/ });
      fireEvent.change(fromInput(), { target: { value: '2026-03-02' } });
      fireEvent.change(driverSelect(), { target: { value: anna.userId } });
      fireEvent.click(applyButton());
      await vi.waitFor(() => expect(tripUrls()).toHaveLength(2));
      const applied = Object.fromEntries(tripUrls()[1]!.searchParams);
      // Typed, never applied: the export must not send it.
      fireEvent.change(fromInput(), { target: { value: '2026-03-10' } });

      fireEvent.click(exportButton());

      await vi.waitFor(() => expect(exportUrls()).toHaveLength(1));
      // The busy label replaces «Eksportēt CSV» while the export runs.
      expect(
        screen.queryByRole('button', { name: lv('carrier.trips.export') }),
      ).toBeNull();
      expect(exportingButton()).toHaveAttribute('aria-busy', 'true');
      // As in T45: a browser drops the focus from a disabled button.
      expect(exportingButton()).toBeEnabled();
      // A second press while the export runs asks for nothing.
      fireEvent.click(exportingButton());
      expect(exportUrls()).toHaveLength(1);
      expect(Object.fromEntries(exportUrls()[0]!.searchParams)).toEqual({
        ...applied,
        from: '2026-03-02',
        driverId: anna.userId,
        lang: 'lv',
      });

      release(answer(200, 'id,day'));

      await vi.waitFor(() => expect(clicked).toHaveLength(1));
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(createObjectURL.mock.calls[0]![0]).toBeInstanceOf(Blob);
      expect(clicked[0]!.download).toBe('trips.csv');
      expect(clicked[0]!.getAttribute('href')).toBe('blob:trips');
      expect(clicked[0]!.isConnected).toBe(false);
      await vi.waitFor(() =>
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:trips'),
      );
      await vi.waitFor(() =>
        expect(exportButton()).toHaveAttribute('aria-busy', 'false'),
      );
      expect(
        screen.queryByRole('button', { name: lv('carrier.trips.exporting') }),
      ).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('T43: says the export is too large, then offline, and keeps the session (failure)', async () => {
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => undefined);
      const exportCsv = vi
        .fn<Handler>()
        .mockResolvedValueOnce(answer(422, { message: 'export_too_large' }))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'));
      serve({ trips: async () => answer(200, page([trip(1)])), exportCsv });

      render(<CarrierTrips />);
      await screen.findByText('Anna Liepa');

      fireEvent.click(exportButton());
      expect(await screen.findByRole('alert')).toHaveTextContent(
        lv('admin.error.export_too_large'),
      );
      await vi.waitFor(() =>
        expect(exportButton()).toHaveAttribute('aria-busy', 'false'),
      );

      fireEvent.click(exportButton());
      await vi.waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          lv('admin.error.offline'),
        ),
      );

      expect(exportUrls()).toHaveLength(2);
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(SESSION_KEY)).not.toBeNull();
      expect(replace).not.toHaveBeenCalled();
      // The list is still there: an export error is the button's alone.
      expect(screen.getByText('Anna Liepa')).toBeInTheDocument();
    });
  });
});
