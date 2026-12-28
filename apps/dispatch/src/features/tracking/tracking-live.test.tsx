import { formatMessage, type TrackingView } from '@taxi/shared';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusLine } from './states';
import { TrackingLive } from './tracking-map';

// Leaflet touches real layout/geometry; jsdom has none. The map div is
// aria-hidden — the TEXT alternative is the tested surface — so a structural
// stub is the honest boundary here.
const mapStub = {
  setView: vi.fn(),
  remove: vi.fn(),
  attributionControl: { setPrefix: vi.fn() },
};
mapStub.setView.mockReturnValue(mapStub); // L.map(...).setView(...) is what gets stored
const markerStub = { setLatLng: vi.fn(), addTo: vi.fn() };
markerStub.addTo.mockReturnValue(markerStub); // L.marker(...).addTo(...) is what gets stored
vi.mock('leaflet', () => ({
  default: {
    map: () => mapStub,
    tileLayer: () => ({ addTo: vi.fn() }),
    marker: () => markerStub,
  },
}));

const TOKEN = 'Ab3_-6qhTGplK0vw'; // 16 base64url chars, same as shared's spec
const POSITION_AT = '2026-08-11T09:00:00.000Z';
const baseView: TrackingView = {
  state: 'arriving',
  card: {
    trip: {
      pickup: 'Hanzas iela, Rīga',
      destination: 'Teika, Rīga',
      totalCents: 1240,
    },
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
      driverName: 'Jānis Bērziņš',
      driverPhotoUrl: null,
      driverRegisterNumber: 'TR-123456',
      plate: 'AB1234',
    },
  },
  position: { lat: 56.95, lng: 24.1, at: POSITION_AT },
  etaMinutes: 4,
  dispatchPhone: '+37160000000',
  updatedAt: POSITION_AT,
};

const okJson = (view: TrackingView) => ({
  ok: true,
  status: 200,
  json: async () => view,
});
const statusOnly = (status: number) => ({
  ok: false,
  status,
  json: async () => ({}),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-08-11T09:30:00.000Z')); // 30 min AFTER the fixture position
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('TrackingLive', () => {
  it('renders a terminal ride from the server view (expected)', async () => {
    render(
      <TrackingLive
        token={TOKEN}
        lang="lv"
        initial={{ ...baseView, state: 'completed' }}
      />,
    );
    // Flush the dynamic import('leaflet') the position effect kicks off.
    await act(async () => {});
    expect(screen.getByText(statusLine('lv', 'completed'))).toBeInTheDocument();
  });

  it('renders status, driver, plate and ETA from the server view (expected)', async () => {
    render(<TrackingLive token={TOKEN} lang="lv" initial={baseView} />);
    await act(async () => {});

    expect(screen.getByText(statusLine('lv', 'arriving'))).toBeInTheDocument();
    expect(screen.getByText('Jānis Bērziņš')).toBeInTheDocument();
    expect(screen.getByText('AB1234')).toBeInTheDocument();
    expect(
      screen.getByText(formatMessage('lv', 'page.eta_minutes', { eta: 4 })),
    ).toBeInTheDocument();
  });

  it("keeps stamping the position's OWN recorded time after a poll (edge — stale GPS)", async () => {
    // Same position.at, NEWER updatedAt: the driver's GPS has gone silent while
    // the ride record keeps ticking. This is the ONLY shape that discriminates
    // — before the first poll, lastSeenAt is null and both implementations agree.
    const polled: TrackingView = {
      ...baseView,
      updatedAt: '2026-08-11T09:30:00.000Z',
    };
    vi.mocked(fetch).mockResolvedValue(okJson(polled) as never);

    render(<TrackingLive token={TOKEN} lang="lv" initial={baseView} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    // Derived, never hardcoded: toLocaleTimeString reads the SYSTEM timezone,
    // so a literal would pass in CI (UTC) and fail on a Europe/Riga dev box.
    const expectedTime = new Date(POSITION_AT).toLocaleTimeString('lv-LV', {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(
      screen.getByText(
        formatMessage('lv', 'page.position_updated', { time: expectedTime }),
      ),
    ).toBeInTheDocument();
  });

  it('never polls once the ride reaches a terminal state (edge)', async () => {
    render(
      <TrackingLive
        token={TOKEN}
        lang="lv"
        initial={{ ...baseView, state: 'completed' }}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    // The `done` short-circuit is the battery/API-cost contract for a
    // finished ride: no interval, no fetch, however long the page stays open.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('stands down for retryAfterSeconds on 429 instead of polling through it (failure — #100)', async () => {
    // THE POINT OF THE FIX. Without the back-off the island keeps polling at
    // 5 s while throttled, so it spends the next window as fast as the server
    // opens it — and `retryAfterSeconds` is computed for nobody.
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ message: 'too_many_requests', retryAfterSeconds: 30 }),
    } as never);

    render(<TrackingLive token={TOKEN} lang="lv" initial={baseView} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);

    // Its own banner, naming the throttle — NOT the "connection lost" alert,
    // which would be a lie about a working system.
    expect(screen.getByRole('status')).toHaveTextContent(
      formatMessage('lv', 'page.too_many_viewers'),
    );
    expect(
      screen.queryByRole('alert'),
    ).not.toBeInTheDocument();

    // 25 s of ticks inside the 30 s window: five more intervals fire and every
    // one of them spends nothing.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);

    // Past the window it resumes on its own — no reload, no second effect run.
    vi.mocked(fetch).mockResolvedValue(okJson(baseView) as never);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('clamps an over-long retryAfterSeconds to the window (edge — #100 AC #2)', async () => {
    // The value crosses a network boundary, and this failure is the opposite
    // of the unreadable-body one: unbounded, a bad number freezes a LIVE page
    // for as long as it says. A day here would leave a rider watching a "wait
    // a moment" banner over a day-old position while the ride happens.
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ message: 'too_many_requests', retryAfterSeconds: 86_400 }),
    } as never);

    render(<TrackingLive token={TOKEN} lang="lv" initial={baseView} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);

    // Clamped to the 60 s window: past it the page recovers on its own.
    vi.mocked(fetch).mockResolvedValue(okJson(baseView) as never);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('falls back to a full window when the 429 body is unreadable (edge — #100)', async () => {
    // A truncated or non-JSON body must not compute a retry instant in the
    // past. Guessing LOW would defeat the throttle the back-off exists to obey.
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => {
        throw new Error('unexpected end of JSON input');
      },
    } as never);

    render(<TrackingLive token={TOKEN} lang="lv" initial={baseView} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);

    // 55 s on: still inside the 60 s fallback, so still nothing spent.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(55_000);
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it('swaps the island for the expired notice when a poll returns 410 (failure)', async () => {
    vi.mocked(fetch).mockResolvedValue(statusOnly(410) as never);

    render(<TrackingLive token={TOKEN} lang="lv" initial={baseView} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      formatMessage('lv', 'page.expired'),
    );
  });
});

describe('the trip card on the page (#326)', () => {
  const trip = baseView.card.trip!;
  const janis = baseView.card.assigned!;
  const anna: typeof janis = {
    carrierName: 'Cits SIA',
    carrierRegisterNumber: '40007654321',
    driverName: 'Anna Kalniņa',
    driverPhotoUrl: null,
    driverRegisterNumber: 'TR-654321',
    plate: 'CD5678',
  };
  const withCard = (card: Partial<TrackingView['card']>): TrackingView => ({
    ...baseView,
    card: { ...baseView.card, ...card },
  });
  const show = async (initial: TrackingView) => {
    const { container } = render(
      <TrackingLive token={TOKEN} lang="lv" initial={initial} />,
    );
    await act(async () => {});
    return container;
  };
  const poll = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
  /** `[label, value as seen]` per row: what a screen reader alone gets is left out. */
  const rows = (container: HTMLElement) =>
    [...container.querySelectorAll('dl > div')].map((row) => {
      const value = row.querySelector('dd')!;
      return [
        row.querySelector('dt')!.textContent,
        (value.querySelector('[aria-hidden="true"]') ?? value).textContent,
      ];
    });

  const RATES = [
    'Tarifs',
    'Pamatlikme €2.00, €0.80 par km, €0.15 par minūti, ne mazāk kā €3.50. Bez piemaksām.',
  ];

  it('shows a phone-booked ride all nine fields, in the rider card order (expected)', async () => {
    expect(rows(await show(baseView))).toEqual([
      ['Pārvadātājs', 'Saktas SIA'],
      ['Pārvadātāja reģistrācijas numurs', '40001234567'],
      ['Šoferis', 'Jānis Bērziņš'],
      ['Numurs taksometru vadītāju reģistrā', 'TR-123456'],
      ['Auto numurs', 'AB1234'],
      ['Cena', '€12.40'],
      RATES,
      ['Iekāpšanas vieta', trip.pickup],
      ['Galamērķis', trip.destination],
    ]);
  });

  it('reads one summary in the heading, and codes letter by letter (expected — screen reader)', async () => {
    const container = await show(baseView);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      /^Brauciena dati\. Šoferis Jānis Bērziņš, auto numurs A B 1 2 3 4\. Cena €12\.40$/,
    );
    // The seen code is silent and the spelled one stands beside it.
    expect(screen.getByText('AB1234')).toHaveAttribute('aria-hidden', 'true');
    for (const spelled of [
      'A B 1 2 3 4',
      'T R - 1 2 3 4 5 6',
      '4 0 0 0 1 2 3 4 5 6 7',
    ]) {
      expect(screen.getByText(spelled)).not.toHaveAttribute('aria-hidden');
    }
    // The status line stays the one speaker: this card re-renders every 5 s.
    expect(container.querySelectorAll('[aria-live], [role]')).toHaveLength(1);
  });

  it('leaves out price and addresses when the api sends none (edge — a ride booked in the app)', async () => {
    const container = await show(withCard({ trip: null }));

    expect(rows(container).map(([label]) => label)).toEqual([
      'Pārvadātājs',
      'Pārvadātāja reģistrācijas numurs',
      'Šoferis',
      'Numurs taksometru vadītāju reģistrā',
      'Auto numurs',
      'Tarifs',
    ]);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      /auto numurs A B 1 2 3 4$/,
    );
  });

  it('says what nobody recorded is missing, and still shows the plate (edge)', async () => {
    const shown = rows(
      await show(
        withCard({
          assigned: {
            ...janis,
            carrierName: null,
            driverName: null,
            driverRegisterNumber: null,
          },
        }),
      ),
    );

    expect(shown[0]).toEqual(['Pārvadātājs', 'nav norādīts']);
    expect(shown[2]).toEqual(['Šoferis', 'nav norādīts']);
    expect(shown[3]).toEqual([
      'Numurs taksometru vadītāju reģistrā',
      'nav norādīts',
    ]);
    expect(shown[4]).toEqual(['Auto numurs', 'AB1234']);
  });

  it('says the driver is not known yet, with price and rates (edge — empty state)', async () => {
    const container = await show({
      ...withCard({ assigned: null }),
      state: 'searching',
      position: null,
      etaMinutes: null,
    });

    expect(
      screen.getByText('Šofera un auto dati vēl nav pieejami'),
    ).toBeInTheDocument();
    expect(rows(container)).toEqual([
      ['Cena', '€12.40'],
      RATES,
      ['Iekāpšanas vieta', trip.pickup],
      ['Galamērķis', trip.destination],
    ]);
  });

  it('has no card on a cancelled ride (edge)', async () => {
    await show({ ...withCard({ assigned: null }), state: 'cancelled' });

    expect(screen.getByText(statusLine('lv', 'cancelled'))).toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('replaces the whole driver when a poll brings another one (edge — a car swap)', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okJson(withCard({ assigned: anna })) as never,
    );
    const container = await show(baseView);
    await poll();

    expect(rows(container).slice(0, 5).map(([, value]) => value)).toEqual([
      'Cits SIA',
      '40007654321',
      'Anna Kalniņa',
      'TR-654321',
      'CD5678',
    ]);
    expect(container).not.toHaveTextContent(/Jānis|AB1234|A B 1 2 3 4/);
  });

  it('keeps the last card under the offline notice when a poll fails (failure)', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    const container = await show(baseView);
    await poll();

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(rows(container)).toHaveLength(9);
  });
});
