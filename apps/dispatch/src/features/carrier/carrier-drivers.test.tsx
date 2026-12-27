import {
  APPROVAL_REASON_LABEL_KEYS,
  formatMessage,
  type AuthSession,
  type CarrierDriver,
} from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CarrierDrivers } from './carrier-drivers';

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

const pending: CarrierDriver = {
  userId: 'd0000000-0000-4000-8000-000000000001',
  displayName: 'Anna Liepa',
  phone: '+37120000001',
  approvalStatus: 'pending',
  registerNumber: 'TR-000001',
  notice: null,
};

const rejected: CarrierDriver = {
  userId: 'd0000000-0000-4000-8000-000000000002',
  displayName: 'Pēteris Ozols',
  phone: '+37120000002',
  approvalStatus: 'rejected',
  registerNumber: 'TR-000002',
  notice: {
    reason: { code: 'reject_requirements_not_met', text: null },
    reviewRequested: false,
  },
};

/** What the form is filled with; also the POST body it must send. */
const typed = {
  displayName: 'Ilze Kalniņa',
  phone: '+37120000003',
  registerNumber: 'TR-000003',
  documentRef: 'scan-0003.pdf',
};

const added: CarrierDriver = {
  userId: 'd0000000-0000-4000-8000-000000000003',
  displayName: typed.displayName,
  phone: typed.phone,
  approvalStatus: 'pending',
  registerNumber: typed.registerNumber,
  notice: null,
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

const callsOf = (method: 'GET' | 'POST') =>
  vi.mocked(fetch).mock.calls.filter(
    ([url, init]) =>
      String(url).endsWith('/carrier/drivers') &&
      (init?.method ?? 'GET') === method,
  );

/**
 * Answers `GET /carrier/drivers` from `lists` in turn (the last one repeats)
 * and `POST /carrier/drivers` from `posts` in turn.
 */
function serve(
  lists: CarrierDriver[][],
  posts: Array<() => Promise<Response>> = [],
) {
  let get = 0;
  let post = 0;
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (!String(url).endsWith('/carrier/drivers'))
      throw new Error(`unexpected fetch ${String(url)}`);
    if (init?.method === 'POST') return posts[post++]!();
    return answer(200, lists[Math.min(get++, lists.length - 1)]);
  });
}

const field = (key: Parameters<typeof lv>[0]) =>
  screen.getByLabelText(lv(key)) as HTMLInputElement;

const FIELD_KEYS = {
  displayName: 'carrier.drivers.field_name',
  phone: 'carrier.drivers.field_phone',
  registerNumber: 'carrier.drivers.field_register',
  documentRef: 'carrier.drivers.field_document',
} as const;

function fill(values: Partial<typeof typed>) {
  for (const [name, value] of Object.entries(values))
    fireEvent.change(field(FIELD_KEYS[name as keyof typeof typed]), {
      target: { value },
    });
}

const addButton = () =>
  screen.getByRole('button', { name: lv('carrier.drivers.add') });

const expectTyped = (values: Partial<typeof typed>) => {
  for (const [name, value] of Object.entries(values))
    expect(field(FIELD_KEYS[name as keyof typeof typed])).toHaveValue(value);
};

let onSignOut: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(carrierSession));
  vi.stubGlobal('fetch', vi.fn());
  onSignOut = vi.fn();
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('CarrierDrivers', () => {
  it('T17: shows the loading status while GET /carrier/drivers is pending (edge)', async () => {
    vi.mocked(fetch).mockReturnValue(new Promise<Response>(() => {}));

    render(<CarrierDrivers onSignOut={onSignOut} />);

    expect(screen.getByText(lv('console.loading'))).toHaveAttribute('role', 'status');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toContain('/carrier/drivers');
  });

  it('T18: says the carrier has no drivers yet and offers [Add driver] (edge)', async () => {
    serve([[]]);

    render(<CarrierDrivers onSignOut={onSignOut} />);

    expect(await screen.findByText(lv('carrier.drivers.empty'))).toBeInTheDocument();
    expect(addButton()).toHaveStyle({ minHeight: '44px' });
    expect(screen.queryByText(lv('console.loading'))).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it("T19: lists each driver's status, and the admin's reason for a rejected one (expected)", async () => {
    serve([[pending, rejected]]);

    render(<CarrierDrivers onSignOut={onSignOut} />);

    const rowOf = async (name: string) =>
      within(
        (await screen.findByRole('rowheader', { name })).closest('tr')!,
      );
    const pendingRow = await rowOf(pending.displayName!);
    expect(pendingRow.getByText(lv('admin.approval.pending'))).toBeInTheDocument();
    expect(pendingRow.getByText(pending.phone)).toBeInTheDocument();
    expect(pendingRow.getByText('—')).toBeInTheDocument();

    const rejectedRow = await rowOf(rejected.displayName!);
    expect(rejectedRow.getByText(lv('admin.approval.rejected'))).toBeInTheDocument();
    expect(
      rejectedRow.getByText(
        lv(APPROVAL_REASON_LABEL_KEYS.reject_requirements_not_met),
      ),
    ).toBeInTheDocument();

    // The table takes its name from the heading; no caption repeats it, so a
    // screen reader reads «Šoferi» once as a heading.
    const table = screen.getByRole('table', { name: lv('carrier.drivers.title') });
    expect(table.querySelector('caption')).toBeNull();
    expect(screen.getAllByText(lv('carrier.drivers.title'))).toHaveLength(1);
  });

  it('T20: shows an alert on a 500 and the retry button fetches again (failure)', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(answer(500))
      .mockResolvedValueOnce(answer(200, [pending]));

    render(<CarrierDrivers onSignOut={onSignOut} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.drivers.load_failed'),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    const retry = screen.getByRole('button', { name: lv('admin.action.retry') });
    expect(retry).toHaveStyle({ minHeight: '44px' });

    fireEvent.click(retry);

    expect(
      await screen.findByRole('rowheader', { name: pending.displayName! }),
    ).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onSignOut).not.toHaveBeenCalled();
  });

  it('T21: says offline when the fetch itself rejects (failure)', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    render(<CarrierDrivers onSignOut={onSignOut} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(screen.queryByText(lv('carrier.drivers.load_failed'))).toBeNull();
  });

  it('T22: adds a driver: one POST with the four values, the list refetched, focus on the heading (expected)', async () => {
    serve([[], [added]], [async () => answer(201, added)]);

    render(<CarrierDrivers onSignOut={onSignOut} />);
    await screen.findByText(lv('carrier.drivers.empty'));
    fireEvent.click(addButton());

    expect(field('carrier.drivers.field_name')).toHaveFocus();
    for (const key of Object.values(FIELD_KEYS))
      expect(field(key)).toHaveStyle({ minHeight: '44px' });
    fill(typed);
    // jsdom has no implicit submission on Enter; clicking the form's submit
    // button is the same submit event Enter fires in a browser.
    fireEvent.click(screen.getByRole('button', { name: lv('carrier.drivers.save') }));

    expect(
      await screen.findByRole('rowheader', { name: typed.displayName }),
    ).toBeInTheDocument();
    expect(callsOf('POST')).toHaveLength(1);
    expect(JSON.parse(String(callsOf('POST')[0]![1]!.body))).toEqual(typed);
    expect(callsOf('GET')).toHaveLength(2);
    expect(
      screen.getByRole('heading', { name: lv('carrier.drivers.title') }),
    ).toHaveFocus();
    expect(screen.getByText(lv('carrier.drivers.saved'))).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
  });

  it.each([
    ['grouped with spaces', '+371 2000 0003'],
    ['grouped with dashes', '+371-2000-0003'],
    ['with a 00 prefix', '0037120000003'],
    ['as a bare Latvian mobile', '20000003'],
  ])('T25: accepts a phone typed %s and sends it as E.164 (edge)', async (_label, phone) => {
    serve([[], [added]], [async () => answer(201, added)]);

    render(<CarrierDrivers onSignOut={onSignOut} />);
    await screen.findByText(lv('carrier.drivers.empty'));
    fireEvent.click(addButton());
    fill({ ...typed, phone });
    fireEvent.click(screen.getByRole('button', { name: lv('carrier.drivers.save') }));

    expect(
      await screen.findByRole('rowheader', { name: typed.displayName }),
    ).toBeInTheDocument();
    expect(screen.queryByText(lv('carrier.drivers.invalid'))).toBeNull();
    expect(callsOf('POST')).toHaveLength(1);
    expect(JSON.parse(String(callsOf('POST')[0]![1]!.body))).toEqual(typed);
  });

  it('T26: refuses a phone with no country code that is not a Latvian mobile, marking only the phone (failure)', async () => {
    serve([[]]);

    render(<CarrierDrivers onSignOut={onSignOut} />);
    await screen.findByText(lv('carrier.drivers.empty'));
    fireEvent.click(addButton());
    fill({ ...typed, phone: '6700 0003' });
    fireEvent.click(screen.getByRole('button', { name: lv('carrier.drivers.save') }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.drivers.invalid'),
    );
    expect(field('carrier.drivers.field_phone')).toHaveAttribute('aria-invalid', 'true');
    expect(field('carrier.drivers.field_name')).toHaveAttribute('aria-invalid', 'false');
    expect(callsOf('POST')).toHaveLength(0);
    expectTyped({ ...typed, phone: '6700 0003' });
  });

  it('T23: keeps what was typed on phone_taken and offline, and keeps the session (failure)', async () => {
    serve(
      [[]],
      [
        async () => answer(409, { message: 'phone_taken', statusCode: 409 }),
        () => Promise.reject(new TypeError('Failed to fetch')),
      ],
    );

    render(<CarrierDrivers onSignOut={onSignOut} />);
    await screen.findByText(lv('carrier.drivers.empty'));
    fireEvent.click(addButton());
    fill(typed);
    const save = screen.getByRole('button', { name: lv('carrier.drivers.save') });

    fireEvent.click(save);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.phone_taken'),
    );
    expectTyped(typed);

    fireEvent.click(save);

    await vi.waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(lv('admin.error.offline')),
    );
    expectTyped(typed);
    expect(callsOf('POST')).toHaveLength(2);
    expect(callsOf('GET')).toHaveLength(1);
    expect(onSignOut).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(screen.queryByText(lv('carrier.drivers.saved'))).toBeNull();
  });

  it('T24: refuses an empty document reference without a request; Cancel returns focus to [Add driver] (failure)', async () => {
    serve([[]]);

    render(<CarrierDrivers onSignOut={onSignOut} />);
    await screen.findByText(lv('carrier.drivers.empty'));
    fireEvent.click(addButton());
    const rest = {
      displayName: typed.displayName,
      phone: typed.phone,
      registerNumber: typed.registerNumber,
    };
    fill(rest);

    fireEvent.click(screen.getByRole('button', { name: lv('carrier.drivers.save') }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.drivers.invalid'),
    );
    expect(field('carrier.drivers.field_document')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(field('carrier.drivers.field_name')).toHaveAttribute(
      'aria-invalid',
      'false',
    );
    // Sighted carriers see which field failed: the border, not only aria.
    expect(field('carrier.drivers.field_document').style.border).toBe(
      '1px solid var(--color-danger)',
    );
    expect(field('carrier.drivers.field_name').style.border).toBe(
      '1px solid var(--color-border)',
    );
    expect(callsOf('POST')).toHaveLength(0);
    expectTyped(rest);

    const cancel = screen.getByRole('button', { name: lv('carrier.drivers.cancel') });
    expect(cancel).toHaveStyle({ minHeight: '44px' });
    expect(
      screen.getByRole('button', { name: lv('carrier.drivers.save') }),
    ).toHaveStyle({ minHeight: '44px' });
    fireEvent.click(cancel);

    expect(addButton()).toHaveFocus();
    expect(screen.queryByRole('form')).toBeNull();
    expect(callsOf('POST')).toHaveLength(0);
  });

  it('T57a: keeps the focus on a busy retry through a second 500, one request per press, then moves it to the heading (failure)', async () => {
    const answers: ((r: Response) => void)[] = [];
    vi.mocked(fetch).mockImplementation(
      () => new Promise<Response>((resolve) => answers.push(resolve)),
    );
    const findRetry = () =>
      screen.findByRole('button', { name: lv('admin.action.retry') });

    render(<CarrierDrivers onSignOut={onSignOut} />);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0]!(answer(500));

    const retry = await findRetry();
    retry.focus();
    fireEvent.click(retry);
    // A second press while the reload runs asks for nothing.
    fireEvent.click(retry);

    await vi.waitFor(() => expect(answers).toHaveLength(2));
    expect(callsOf('GET')).toHaveLength(2);
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute('aria-busy', 'true');
    // A browser drops the focus from a disabled button; jsdom does not, so
    // being enabled is what keeps the focus there.
    expect(retry).toBeEnabled();
    answers[1]!(answer(500));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.drivers.load_failed'),
    );
    expect(await findRetry()).toBe(retry);
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    answers[2]!(answer(200, [pending]));

    expect(
      await screen.findByRole('rowheader', { name: pending.displayName! }),
    ).toBeInTheDocument();
    expect(callsOf('GET')).toHaveLength(3);
    // The focus moves in an effect, which may run after the row is found.
    await vi.waitFor(() =>
      expect(
        screen.getByRole('heading', { name: lv('carrier.drivers.title') }),
      ).toHaveFocus(),
    );
  });

  it('T57b: leaves a focus moved elsewhere alone when the retry succeeds (edge)', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(answer(500))
      .mockResolvedValueOnce(answer(200, [pending]));

    const { rerender } = render(<CarrierDrivers onSignOut={onSignOut} />);
    const retry = await screen.findByRole('button', {
      name: lv('admin.action.retry'),
    });
    addButton().focus();
    fireEvent.click(retry);

    await screen.findByRole('rowheader', { name: pending.displayName! });
    // React runs a waiting effect before a new render, so a focus move that
    // is still to come happens here, before the assertion.
    rerender(<CarrierDrivers onSignOut={onSignOut} />);
    expect(addButton()).toHaveFocus();
  });

  it('T58: keeps the submit busy, enabled and focused and Cancel disabled while the POST runs, sends one POST, then says «Saglabāt» and allows Cancel again after phone_taken (failure)', async () => {
    let release: (r: Response) => void = () => undefined;
    serve(
      [[]],
      [
        () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
      ],
    );

    render(<CarrierDrivers onSignOut={onSignOut} />);
    await screen.findByText(lv('carrier.drivers.empty'));
    fireEvent.click(addButton());
    fill(typed);
    const save = screen.getByRole('button', {
      name: lv('carrier.drivers.save'),
    });
    save.focus();

    fireEvent.click(save);

    await vi.waitFor(() => expect(callsOf('POST')).toHaveLength(1));
    expect(
      screen.getByRole('button', { name: lv('carrier.drivers.saving') }),
    ).toBe(save);
    expect(save).toHaveAttribute('aria-busy', 'true');
    // A browser drops the focus from a disabled button; jsdom does not, so
    // being enabled is what keeps the focus there.
    expect(save).toBeEnabled();
    expect(save).toHaveFocus();
    const cancel = screen.getByRole('button', {
      name: lv('carrier.drivers.cancel'),
    });
    // The driver is being added: closing the form would hide a refusal.
    expect(cancel).toBeDisabled();
    // A second submit while the POST runs sends nothing.
    fireEvent.click(save);
    await vi.waitFor(() => expect(save).toHaveFocus());
    expect(callsOf('POST')).toHaveLength(1);

    release(answer(409, { message: 'phone_taken', statusCode: 409 }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.phone_taken'),
    );
    expect(save).toHaveAccessibleName(lv('carrier.drivers.save'));
    expect(save).toHaveAttribute('aria-busy', 'false');
    expect(cancel).toBeEnabled();
    expect(callsOf('POST')).toHaveLength(1);
    expectTyped(typed);
  });
});
