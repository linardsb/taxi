import {
  formatMessage,
  type AuthSession,
  type CarrierLicenceList,
} from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CarrierLicences } from './carrier-licences';

// ONE router object, as Next's is: the load effect depends on it, so a mock
// minting a new router per render would refetch on every render.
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

const carrierRow = {
  number: 'ATD-0001',
  expiresOn: '2001-01-01',
  state: 'expired',
} as const;

// In the api's order, which is neither alphabetical nor by state here: the
// screen must keep it, never sort.
const carded = {
  vehicleId: 'e0000000-0000-4000-8000-000000000001',
  plate: 'ZZ-9001',
  number: 'LK-9001',
  expiresOn: '2028-06-30',
  state: 'valid',
  status: 'checked',
} as const;

const uncarded = {
  vehicleId: 'e0000000-0000-4000-8000-000000000002',
  plate: 'AA-1002',
  number: null,
  expiresOn: null,
  state: 'none',
  status: 'no_card',
} as const;

const list = (
  vehicles: CarrierLicenceList['vehicles'] = [carded, uncarded],
): CarrierLicenceList => ({ carrier: carrierRow, vehicles });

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

/** Each fetch waits until the test answers it, in order. */
function queue() {
  const answers: ((r: Response) => void)[] = [];
  vi.mocked(fetch).mockImplementation(
    () => new Promise<Response>((resolve) => answers.push(resolve)),
  );
  return answers;
}

const retryButton = () =>
  screen.findByRole('button', { name: lv('admin.action.retry') });

const heading = () =>
  screen.getByRole('heading', { level: 1, name: lv('carrier.licences.title') });

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(carrierSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('CarrierLicences', () => {
  it('T50: shows the loading status while GET /carrier/licences is pending (edge)', async () => {
    vi.mocked(fetch).mockReturnValue(new Promise<Response>(() => {}));

    render(<CarrierLicences />);

    expect(screen.getByRole('status')).toHaveTextContent(lv('console.loading'));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toContain(
      '/carrier/licences',
    );
    expect(screen.queryByRole('table')).toBeNull();
  });

  it("T51: lists the carrier's licence, then each car in the api's order, with its state, its approval and «—» for what is missing (expected)", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(answer(200, list()));

    render(<CarrierLicences />);

    const table = await screen.findByRole('table', {
      name: lv('carrier.licences.title'),
    });
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((h) => h.textContent),
    ).toEqual([
      lv('carrier.licences.carrier_row'),
      carded.plate,
      uncarded.plate,
    ]);

    const rowOf = (name: string) =>
      within(within(table).getByRole('rowheader', { name }).closest('tr')!);
    const own = rowOf(lv('carrier.licences.carrier_row'));
    expect(own.getByText(carrierRow.number)).toBeInTheDocument();
    expect(own.getByText(carrierRow.expiresOn)).toBeInTheDocument();
    expect(
      own.getByText(lv('carrier.licences.state_expired')),
    ).toBeInTheDocument();
    // The approval, the last column: the carrier's own licence has none.
    expect(own.getAllByRole('cell').at(-1)).toHaveTextContent(/^—$/);

    const withCard = rowOf(carded.plate);
    expect(withCard.getByText(carded.number)).toBeInTheDocument();
    expect(withCard.getByText(carded.expiresOn)).toBeInTheDocument();
    expect(
      withCard.getByText(lv('carrier.licences.state_valid')),
    ).toBeInTheDocument();
    expect(
      withCard.getByText(lv('carrier.vehicles.status_checked')),
    ).toBeInTheDocument();

    const noCard = rowOf(uncarded.plate);
    expect(
      noCard.getByText(lv('carrier.licences.state_none')),
    ).toBeInTheDocument();
    // The number and the expiry, both null, and the approval.
    expect(noCard.getAllByText('—')).toHaveLength(3);

    expect(screen.queryByText(lv('carrier.licences.no_cars'))).toBeNull();
    expect(screen.queryByText(lv('console.loading'))).toBeNull();
  });

  it('T101: never calls the card of a waiting or rejected car valid, and shows where each car stands (edge)', async () => {
    const waiting = {
      ...carded,
      state: 'unapproved',
      status: 'pending',
    } as const;
    const rejected = {
      ...waiting,
      vehicleId: 'e0000000-0000-4000-8000-000000000003',
      plate: 'BB-2003',
      number: 'LK-2003',
      status: 'rejected',
    } as const;
    vi.mocked(fetch).mockResolvedValueOnce(
      answer(200, list([waiting, rejected])),
    );

    render(<CarrierLicences />);

    const table = await screen.findByRole('table');
    for (const [plate, status] of [
      [waiting.plate, lv('admin.approval.pending')],
      [rejected.plate, lv('admin.approval.rejected')],
    ] as const) {
      const row = within(
        within(table).getByRole('rowheader', { name: plate }).closest('tr')!,
      );
      expect(
        row.getByText(lv('carrier.licences.state_unapproved')),
      ).toBeInTheDocument();
      expect(row.getByText(status)).toBeInTheDocument();
    }
    expect(
      within(table).queryByText(lv('carrier.licences.state_valid')),
    ).toBeNull();
  });

  it('T52: shows the carrier row and says no cars are linked yet (edge)', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(answer(200, list([])));

    render(<CarrierLicences />);

    expect(
      await screen.findByText(lv('carrier.licences.no_cars')),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('table'))
        .getAllByRole('rowheader')
        .map((h) => h.textContent),
    ).toEqual([lv('carrier.licences.carrier_row')]);
  });

  it('T53: keeps the focus on a busy retry through a second 500, then moves it to the heading (failure)', async () => {
    const answers = queue();

    render(<CarrierLicences />);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0]!(answer(500));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.licences.load_failed'),
    );
    const retry = await retryButton();
    retry.focus();
    fireEvent.click(retry);

    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(screen.getByRole('button', { name: lv('admin.action.retry') })).toBe(
      retry,
    );
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute('aria-busy', 'true');
    // A browser drops the focus from a disabled button; jsdom does not, so
    // being enabled is what keeps the focus there.
    expect(retry).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    answers[1]!(answer(500));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.licences.load_failed'),
    );
    expect(retry).toHaveAttribute('aria-busy', 'false');
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    answers[2]!(answer(200, list()));

    await screen.findByRole('table');
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.queryByRole('button', { name: lv('admin.action.retry') }),
    ).toBeNull();
  });

  it('T54: says offline when the fetch rejects, then drops the session and goes to /login on a 403 (failure)', async () => {
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(answer(403));

    render(<CarrierLicences />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(screen.queryByText(lv('carrier.licences.load_failed'))).toBeNull();
    expect(window.localStorage.getItem(SESSION_KEY)).not.toBeNull();

    fireEvent.click(await retryButton());

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
