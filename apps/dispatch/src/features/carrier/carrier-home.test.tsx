import { formatMessage, type AuthSession } from '@taxi/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CarrierHome } from './carrier-home';

// ONE router object, as Next's is: the load effect depends on it, so a mock
// minting a new router per render would refetch on every render.
const { router, replace } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, push: vi.fn() } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const lv = (key: Parameters<typeof formatMessage>[1]) => formatMessage('lv', key);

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

const carrier = {
  id: 'c0000000-0000-4000-8000-00000000000a',
  legalName: 'SIA Rīgas Taksometri',
  registerNumber: '40001234567',
  vatStatus: 'registered',
  status: 'active',
  licence: {
    number: 'ATD-0001',
    expiresOn: '2027-03-31',
    documentRef: 'scan-0001.pdf',
    verifiedBy: 'admin_document_check',
  },
  createdAt: '2026-12-01T00:00:00.000Z',
};

/** A response as `adminFetch` reads it: `text()` for the body. */
const answer = (status: number, body?: unknown) => {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  } as Response;
};

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(carrierSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('CarrierHome', () => {
  it('shows the loading status while GET /carrier/me is pending (edge)', async () => {
    vi.mocked(fetch).mockReturnValue(new Promise<Response>(() => {}));

    render(<CarrierHome />);

    expect(screen.getByRole('status')).toHaveTextContent(lv('console.loading'));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toContain('/carrier/me');
  });

  it("renders the carrier's legal name and the empty state; sign-out clears the session (expected)", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(answer(200, carrier))
      .mockResolvedValueOnce(answer(200, []));

    render(<CarrierHome />);

    expect(
      await screen.findByRole('heading', { level: 1 }),
    ).toHaveTextContent(carrier.legalName);
    expect(await screen.findByText(lv('carrier.drivers.empty'))).toBeInTheDocument();
    expect(String(vi.mocked(fetch).mock.calls[1]![0])).toContain('/carrier/drivers');
    // The drivers list keeps an always-present `role="status"` live region for
    // its saved message, so "loading is gone" is asserted on the loading text.
    expect(screen.queryByText(lv('console.loading'))).toBeNull();

    const signOut = screen.getByRole('button', { name: lv('admin.nav.logout') });
    expect(signOut).toHaveStyle({ minHeight: '44px' });
    fireEvent.click(signOut);

    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(replace).toHaveBeenCalledWith('/login');
  });

  it('shows an alert on a 500 and the retry button fetches again (failure)', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(answer(500))
      .mockReturnValueOnce(new Promise<Response>(() => {}));

    render(<CarrierHome />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.error'),
    );
    expect(fetch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: lv('admin.action.retry') }));

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('status')).toHaveTextContent(lv('console.loading'));
  });

  it('says offline when the fetch itself rejects (failure)', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    render(<CarrierHome />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(screen.queryByText(lv('carrier.error'))).toBeNull();
  });

  it('drops the session and bounces to /login on a 403 (failure)', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(answer(403));

    render(<CarrierHome />);

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
