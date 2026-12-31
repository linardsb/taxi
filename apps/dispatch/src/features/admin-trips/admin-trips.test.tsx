import type { AdminTrip, AdminTripPage } from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adminSession,
  DRIVER_A,
  DRIVER_B,
  SESSION_KEY,
  summary,
} from '../admin-drivers/test/fixtures';
import { AdminTrips } from './admin-trips';

// ONE router object, as Next's is: the load effect depends on it.
const { router, replace } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, push: vi.fn() } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const trip = (n: number, over: Partial<AdminTrip> = {}): AdminTrip => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  day: '2026-03-20',
  time: `1${n}:00`,
  status: 'provided',
  reasonCode: null,
  pickupArea: 'Rīgas centrs',
  fareCents: 1240,
  driverId: DRIVER_A,
  driverName: 'Jānis Ozols',
  carrierName: 'SIA Alfa',
  commissionCents: 186,
  ...over,
});

const page = (trips: AdminTrip[]): AdminTripPage => ({
  trips,
  nextBefore: null,
});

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

/** Routes `fetch` by path, since two loads start on mount. Any other path throws. */
function serve(handlers: {
  trips: Handler;
  drivers?: Handler;
  exportCsv?: Handler;
}) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://api.test');
    if (url.pathname.endsWith('/admin/drivers'))
      return (handlers.drivers ?? (async () => answer(200, [])))(url);
    if (url.pathname.endsWith('/admin/trips/export'))
      return (handlers.exportCsv ?? (async () => answer(200, 'id')))(url);
    if (url.pathname.endsWith('/admin/trips')) return handlers.trips(url);
    throw new Error(`unexpected fetch ${url.href}`);
  });
}

const urlsTo = (path: string) =>
  vi
    .mocked(fetch)
    .mock.calls.map(([input]) => new URL(String(input), 'http://api.test'))
    .filter((url) => url.pathname.endsWith(path));

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(adminSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('AdminTrips', () => {
  it('W1: loads the last 30 days and every driver, and shows fare, carrier and commission (expected)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-30T12:00:00Z'));
    serve({
      trips: async () =>
        answer(
          200,
          page([
            trip(1),
            trip(2, {
              status: 'cancelled',
              fareCents: null,
              commissionCents: null,
            }),
            trip(3, { carrierName: null }),
          ]),
        ),
    });

    render(<AdminTrips />);

    const table = await screen.findByRole('table');
    const trips = urlsTo('/admin/trips');
    expect(trips).toHaveLength(1);
    expect(Object.fromEntries(trips[0]!.searchParams)).toEqual({
      from: '2026-03-01',
      to: '2026-03-30',
    });
    expect(urlsTo('/admin/drivers')).toHaveLength(1);

    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(headers).toHaveLength(9);
    expect(headers.slice(-2)).toEqual(['Pārvadātājs', 'Komisija']);

    const [, provided, cancelled, noCarrier] =
      within(table).getAllByRole('row');
    const cells = (row: HTMLElement) =>
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent);
    expect(cells(provided!).slice(6)).toEqual(['€12.40', 'SIA Alfa', '€1.86']);
    expect(cells(cancelled!)[6]).toBe('—');
    expect(cells(cancelled!)[8]).toBe('—');
    expect(cells(noCarrier!)[7]).toBe('Nav norādīts');
  });

  it('W2: [Eksportēt CSV] asks the admin export route once, with lang=lv (expected)', async () => {
    const original = {
      create: URL.createObjectURL,
      revoke: URL.revokeObjectURL,
    };
    URL.createObjectURL = vi.fn(() => 'blob:trips');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
      () => undefined,
    );
    try {
      serve({ trips: async () => answer(200, page([trip(1)])) });

      render(<AdminTrips />);
      await screen.findByRole('table');
      fireEvent.click(screen.getByRole('button', { name: 'Eksportēt CSV' }));

      await vi.waitFor(() =>
        expect(urlsTo('/admin/trips/export')).toHaveLength(1),
      );
      const [url] = urlsTo('/admin/trips/export');
      expect(url!.searchParams.get('lang')).toBe('lv');
      expect(Object.fromEntries(url!.searchParams)).toEqual({
        ...Object.fromEntries(urlsTo('/admin/trips')[0]!.searchParams),
        lang: 'lv',
      });
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    }
  });

  it('W3: the driver filter offers every driver by name and phone (expected)', async () => {
    serve({
      trips: async () => answer(200, page([])),
      drivers: async () =>
        answer(200, [
          summary(DRIVER_A, 'Jānis Ozols', 'AB-1234'),
          summary(DRIVER_B, 'Anna Liepa', 'CD-5678'),
        ]),
    });

    render(<AdminTrips />);

    await screen.findByRole('option', { name: /Anna Liepa/ });
    const select = screen.getByRole('combobox');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'Visi šoferi',
      'Jānis Ozols (+37120000001)',
      'Anna Liepa (+37120000001)',
    ]);
  });

  it('W4: a 403 on the trips drops the session and goes to /login (failure)', async () => {
    serve({ trips: async () => answer(403) });

    render(<AdminTrips />);

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
  });
});
