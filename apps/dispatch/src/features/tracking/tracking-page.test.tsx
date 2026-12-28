import { formatMessage, LANGUAGES, type TrackingView } from '@taxi/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrackingPage, { generateMetadata } from '@/app/t/[token]/page';

// `vi.mock` is per-file, so the island's leaflet stub is duplicated here
// rather than shared — two copies beat a fixture that still needs mocking
// in every file that loads it.
const mapStub = {
  setView: vi.fn(),
  remove: vi.fn(),
  attributionControl: { setPrefix: vi.fn() },
};
mapStub.setView.mockReturnValue(mapStub);
const markerStub = { setLatLng: vi.fn(), addTo: vi.fn() };
markerStub.addTo.mockReturnValue(markerStub);
vi.mock('leaflet', () => ({
  default: {
    map: () => mapStub,
    tileLayer: () => ({ addTo: vi.fn() }),
    marker: () => markerStub,
    icon: vi.fn(),
  },
}));

const TOKEN = 'Ab3_-6qhTGplK0vw';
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
  position: { lat: 56.95, lng: 24.1, at: '2026-08-11T09:00:00.000Z' },
  etaMinutes: 4,
  dispatchPhone: '+37160000000',
  updatedAt: '2026-08-11T09:00:00.000Z',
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

/**
 * The page is an async server component: call it, then render the (all-sync)
 * tree it returns. `params`/`searchParams` are Promises in Next 16.
 */
const renderPage = async (
  searchParams: Record<string, string | string[]> = {},
) => {
  const tree = await TrackingPage({
    params: Promise.resolve({ token: TOKEN }),
    searchParams: Promise.resolve(searchParams),
  });
  render(tree);
  // Real timers here (the page does not poll) — flush the island's dynamic
  // import('leaflet') so it does not resolve outside act().
  await act(async () => {});
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('TrackingPage', () => {
  it('exposes the retry control as a named link when the API is down (failure — M2)', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('ECONNREFUSED'));
    await renderPage();

    // One query, three contracts: the control exists, it is a real `link` for
    // assistive tech, and its accessible name comes from the catalog. A
    // hardcoded `↻` or an icon-only control fails it.
    expect(
      screen.getByRole('link', { name: formatMessage('lv', 'page.retry') }),
    ).toBeInTheDocument();
  });

  it('renders the ride, the language switcher and a tel: dispatch link (expected)', async () => {
    vi.mocked(fetch).mockResolvedValue(okJson(baseView) as never);
    await renderPage();

    expect(
      screen.getByRole('heading', { name: formatMessage('lv', 'page.title') }),
    ).toBeInTheDocument();

    // Only the two NON-active languages are offered.
    expect(screen.getByRole('link', { name: 'ru' })).toHaveAttribute(
      'href',
      `/t/${TOKEN}?lang=ru`,
    );
    expect(screen.getByRole('link', { name: 'en' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'lv' })).not.toBeInTheDocument();

    expect(
      screen.getByRole('link', {
        name: formatMessage('lv', 'page.call_dispatch'),
      }),
    ).toHaveAttribute('href', 'tel:+37160000000');
  });

  it('normalizes an unknown or array-valued ?lang (edge)', async () => {
    vi.mocked(fetch).mockResolvedValue(okJson(baseView) as never);

    await renderPage({ lang: 'xx' }); // unknown → default lv
    expect(
      screen.getByRole('heading', { name: formatMessage('lv', 'page.title') }),
    ).toBeInTheDocument();
  });

  it('takes the first value of a repeated ?lang (edge)', async () => {
    vi.mocked(fetch).mockResolvedValue(okJson(baseView) as never);

    await renderPage({ lang: ['ru', 'en'] }); // array → first valid value
    expect(
      screen.getByRole('heading', { name: formatMessage('ru', 'page.title') }),
    ).toBeInTheDocument();
  });

  it('names the throttle instead of claiming the platform is down on 429 (failure — #100)', async () => {
    // THE BUG THIS CLOSES. 429 used to fall into the generic `!res.ok` branch
    // and render "connection lost" — the rider told the platform is broken
    // while their ride is fine and the throttle is working as designed.
    vi.mocked(fetch).mockResolvedValue(statusOnly(429) as never);
    await renderPage();

    expect(
      screen.getByRole('heading', {
        name: formatMessage('lv', 'page.too_many_viewers'),
      }),
    ).toBeInTheDocument();

    // Not the api_down screen, and no retry link: a reload spends another
    // request against the same window and makes the throttle worse.
    expect(
      screen.queryByText(
        formatMessage('lv', 'page.connection_lost', { time: '—' }),
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: formatMessage('lv', 'page.retry') }),
    ).not.toBeInTheDocument();
  });

  it('shows the catalog notice for 404 and 410 (failure)', async () => {
    vi.mocked(fetch).mockResolvedValue(statusOnly(404) as never);
    await renderPage();
    expect(
      screen.getByRole('heading', {
        name: formatMessage('lv', 'page.not_found'),
      }),
    ).toBeInTheDocument();

    cleanup(); // second render in one test — drop the first tree explicitly

    vi.mocked(fetch).mockResolvedValue(statusOnly(410) as never);
    await renderPage();
    expect(
      screen.getByRole('heading', { name: formatMessage('lv', 'page.expired') }),
    ).toBeInTheDocument();
  });
});

describe('the rules and complaints on the page (#326)', () => {
  const rulesIn = () => document.querySelector('details')!;

  it.each(LANGUAGES)('carries every approved text in %s, with the complaints address (expected)', async (lang) => {
    vi.mocked(fetch).mockResolvedValue(okJson(baseView) as never);
    await renderPage({ lang });

    // In the page itself, closed or open: no JavaScript is needed to read them.
    const email = 'sudzibas@example.invalid';
    const texts = [...rulesIn().querySelectorAll('summary, h2, p')].map(
      (node) => node.textContent,
    );
    expect(texts).toEqual([
      formatMessage(lang, 'rider.rules.title'),
      formatMessage(lang, 'rider.rules.passengers_title'),
      formatMessage(lang, 'rider.rules.luggage'),
      formatMessage(lang, 'rider.rules.refusal'),
      formatMessage(lang, 'rider.rules.liability'),
      formatMessage(lang, 'rider.rules.complaints_title'),
      formatMessage(lang, 'rider.rules.complaints', { email }),
      formatMessage(lang, 'rider.rules.disputes_title'),
      formatMessage(lang, 'rider.rules.disputes_ptac'),
      formatMessage(lang, 'rider.rules.disputes_commission'),
    ]);
    expect(texts[6]).toContain(email);
    expect(rulesIn().querySelector('summary')).toHaveStyle({
      minHeight: '44px',
    });
  });

  it('keeps the rules when the ride is cancelled (edge)', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okJson({ ...baseView, state: 'cancelled' }) as never,
    );
    await renderPage();

    expect(rulesIn()).toBeInTheDocument();
  });

  it('puts the ETA first, then the card, the call and the rules (expected)', async () => {
    vi.mocked(fetch).mockResolvedValue(okJson(baseView) as never);
    await renderPage();

    const inOrder = [
      screen.getByText(formatMessage('lv', 'page.eta_minutes', { eta: 4 })),
      screen.getByRole('heading', { name: /^Brauciena dati/ }),
      screen.getByRole('link', {
        name: formatMessage('lv', 'page.call_dispatch'),
      }),
      rulesIn(),
    ];
    for (const [i, node] of inOrder.slice(1).entries()) {
      expect(
        inOrder[i]!.compareDocumentPosition(node) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });
});

describe('generateMetadata', () => {
  it('titles the document from the requested language catalog (expected)', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ token: TOKEN }),
      searchParams: Promise.resolve({ lang: 'ru' }),
    });
    expect(metadata.title).toBe(formatMessage('ru', 'page.title'));
  });

  it('keeps the page out of search indexes (expected — #247)', async () => {
    // The token in the path is a bearer credential and the page needs no
    // login, so an indexed URL is a leaked one. This assertion exists so that
    // a later edit to the returned object cannot drop the tag silently — the
    // page renders identically with or without it.
    const metadata = await generateMetadata({
      params: Promise.resolve({ token: TOKEN }),
      searchParams: Promise.resolve({}),
    });

    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
