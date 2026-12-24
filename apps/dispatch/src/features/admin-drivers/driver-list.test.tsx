import { formatMessage, type MessageKey } from '@taxi/shared';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriverList } from './driver-list';
import {
  adminSession,
  calls,
  DRIVER_A,
  DRIVER_B,
  detail,
  routeFetch,
  SESSION_KEY,
  summary,
} from './test/fixtures';

// ONE router object, as Next's is: the load effect depends on it, so a mock
// minting a new router per render would refetch on every render.
const { router, replace } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, push: vi.fn() } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const lv = (key: Parameters<typeof formatMessage>[1]) => formatMessage('lv', key);

const twoPending = [
  summary(DRIVER_A, 'Jānis Ozols', 'AB-1234'),
  summary(DRIVER_B, 'Anna Bērziņa', 'CD-5678'),
];

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(adminSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const renderList = (onFilterChange = vi.fn()) =>
  render(<DriverList filter="pending" onFilterChange={onFilterChange} />);

const rowOf = (name: string) =>
  screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement;

const gets = () => calls().filter(([m]) => m === 'GET').length;
const puts = () => calls().filter(([m]) => m === 'PUT').length;

/** The decision dialog, by its accessible name: the verb's title with the driver. */
const dialogOf = (title: MessageKey, name: string) =>
  screen.getByRole('dialog', { name: formatMessage('lv', title, { name }) });

/**
 * Opens a row's decision as the keyboard would: focus first (jsdom's click
 * does not move focus), so the dialog captures its opener.
 */
const openDecision = (name: string, verb: MessageKey) => {
  const button = within(rowOf(name)).getByRole('button', { name: lv(verb) });
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  return button;
};

const chooseReason = (dialog: HTMLElement, code: string) =>
  fireEvent.change(within(dialog).getByLabelText(lv('admin.decision.reason')), {
    target: { value: code },
  });

/** The confirm repeats the verb; focused first so a focus move is observable. */
const pressConfirm = (dialog: HTMLElement, verb: MessageKey) => {
  const confirm = within(dialog).getByRole('button', { name: lv(verb) });
  confirm.focus();
  fireEvent.click(confirm);
  return confirm;
};

describe('DriverList', () => {
  it('renders pending rows with plate and category (expected)', async () => {
    routeFetch([{ path: '/admin/drivers?approval=pending', body: twoPending }]);
    renderList();

    expect(screen.getByText(lv('console.loading'))).toBeInTheDocument();
    const row = await screen.findByRole('rowheader', { name: 'Jānis Ozols' });
    expect(row.closest('tr')).toHaveTextContent(
      `AB-1234 · ${lv('admin.category.standard')}`,
    );
    expect(screen.getAllByRole('row')).toHaveLength(3); // header + 2
  });

  it('shows the pending empty state when nobody is waiting (edge)', async () => {
    routeFetch([{ path: '/admin/drivers?approval=pending', body: [] }]);
    renderList();

    expect(await screen.findByText(lv('admin.drivers.empty_pending'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('names whose row a repeated button acts on (edge)', async () => {
    routeFetch([{ path: '/admin/drivers', body: twoPending }]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Anna Bērziņa' });

    const approve = within(rowOf('Anna Bērziņa')).getByRole('button', {
      name: lv('admin.action.approve'),
    });
    expect(approve).toHaveAccessibleDescription('Anna Bērziņa');
    // Open carries the filter, so the detail's Back returns to this queue.
    expect(
      within(rowOf('Anna Bērziņa')).getByRole('link', { name: lv('admin.action.open') }),
    ).toHaveAttribute('href', `/admin/drivers?approval=pending&id=${DRIVER_B}`);
  });

  it('approves from the keyboard through the reason dialog: the row leaves, focus parks on the heading (expected)', async () => {
    // T23 (success half).
    routeFetch([
      { path: '/admin/drivers', body: twoPending },
      {
        method: 'PUT',
        path: `/admin/drivers/${DRIVER_A}/approval`,
        body: detail({ approvalStatus: 'approved' }),
      },
      { path: '/admin/drivers', body: [twoPending[1]] },
    ]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    // jsdom has no native Tab order (no user-event here): focus each button
    // directly, prove it is focusable, then activate it as Enter would.
    openDecision('Jānis Ozols', 'admin.action.approve');
    const dialog = dialogOf('admin.decision.title_approve', 'Jānis Ozols');
    chooseReason(dialog, 'approve_checks_passed');
    pressConfirm(dialog, 'admin.action.approve');

    await vi.waitFor(() =>
      expect(screen.queryByRole('rowheader', { name: 'Jānis Ozols' })).toBeNull(),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls()).toContainEqual([
      'PUT',
      expect.stringContaining(`/admin/drivers/${DRIVER_A}/approval`),
      { decision: 'approve', reasonCode: 'approve_checks_passed', reasonText: null },
    ]);
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: lv('admin.drivers.title') }),
      ),
    );
    expect(screen.getByText(lv('admin.saved'))).toBeInTheDocument();
    // The decision refetches the queue after dropping the row.
    await vi.waitFor(() => expect(gets()).toBe(2));
  });

  it('keeps the row and shows the refusal inside the dialog when a reject hits an on-ride driver (failure)', async () => {
    routeFetch([
      { path: '/admin/drivers', body: twoPending },
      {
        method: 'PUT',
        path: '/approval',
        status: 409,
        body: { message: 'driver_on_ride', statusCode: 409 },
      },
    ]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    openDecision('Jānis Ozols', 'admin.action.reject');
    const dialog = dialogOf('admin.decision.title_reject', 'Jānis Ozols');
    chooseReason(dialog, 'reject_documents_missing');
    pressConfirm(dialog, 'admin.action.reject');

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      lv('admin.error.driver_on_ride'),
    );
    // Inside the dialog, not as a page alert.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(dialog.isConnected).toBe(true);
    expect(screen.getByRole('rowheader', { name: 'Jānis Ozols' })).toBeInTheDocument();
    // A refusal that is not a stale status does not refetch.
    expect(gets()).toBe(1);
  });

  it('shows an error with a retry that reloads (failure)', async () => {
    routeFetch([
      { path: '/admin/drivers', status: 500 },
      { path: '/admin/drivers', body: twoPending },
    ]);
    renderList();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.drivers.load_failed'),
    );
    fireEvent.click(screen.getByRole('button', { name: lv('admin.action.retry') }));

    expect(await screen.findByRole('rowheader', { name: 'Jānis Ozols' })).toBeInTheDocument();
  });

  it('drops a non-admin session and bounces to /login (failure)', async () => {
    routeFetch([
      { path: '/admin/drivers', status: 403, body: { message: 'insufficient_role' } },
    ]);
    renderList();

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hands a filter change to the caller (expected)', async () => {
    routeFetch([{ path: '/admin/drivers', body: [] }]);
    const onFilterChange = vi.fn();
    renderList(onFilterChange);

    fireEvent.click(screen.getByRole('radio', { name: lv('admin.approval.rejected') }));

    expect(onFilterChange).toHaveBeenCalledWith('rejected');
    expect(
      screen.getByRole('group', { name: lv('admin.drivers.filter') }),
    ).toBeInTheDocument();
  });
});

describe('DriverList — decisions (#319)', () => {
  // T17
  it.each([
    ['pending', ['admin.action.approve', 'admin.action.reject']],
    ['approved', ['admin.action.suspend', 'admin.action.reject']],
    ['suspended', ['admin.action.reinstate', 'admin.action.reject']],
    ['rejected', ['admin.action.approve']],
  ] as const)('offers a %s driver only the moves the table allows (expected)', async (status, verbs) => {
    routeFetch([
      {
        path: `/admin/drivers?approval=${status}`,
        body: [{ ...summary(DRIVER_A, 'Jānis Ozols', 'AB-1234'), approvalStatus: status }],
      },
    ]);
    render(<DriverList filter={status} onFilterChange={vi.fn()} />);
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    // The exact list: no "reset to pending", nothing the table refuses.
    expect(
      within(rowOf('Jānis Ozols'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(verbs.map((v) => lv(v)));
  });

  // T18
  it.each([
    ['pending', 'admin.action.approve', 'admin.decision.title_approve', 'approve_'],
    ['pending', 'admin.action.reject', 'admin.decision.title_reject', 'reject_'],
    ['approved', 'admin.action.suspend', 'admin.decision.title_suspend', 'suspend_'],
    ['suspended', 'admin.action.reinstate', 'admin.decision.title_reinstate', 'reinstate_'],
  ] as const)(
    'a %s driver\'s %s opens the reason dialog with nothing chosen; confirm without a reason sends nothing (edge)',
    async (status, verb, title, codePrefix) => {
      routeFetch([
        {
          path: `/admin/drivers?approval=${status}`,
          body: [{ ...summary(DRIVER_B, 'Anna Bērziņa', 'CD-5678'), approvalStatus: status }],
        },
      ]);
      render(<DriverList filter={status} onFilterChange={vi.fn()} />);
      await screen.findByRole('rowheader', { name: 'Anna Bērziņa' });

      openDecision('Anna Bērziņa', verb);
      const dialog = dialogOf(title, 'Anna Bērziņa');
      expect(dialog).toHaveAttribute('aria-modal', 'true');

      const select = within(dialog).getByLabelText<HTMLSelectElement>(
        lv('admin.decision.reason'),
      );
      expect(select).toHaveValue('');
      // The shell focuses the picker first, not the confirm.
      expect(document.activeElement).toBe(select);
      // Only this decision's reasons, behind a disabled placeholder.
      const options = within(select).getAllByRole<HTMLOptionElement>('option');
      expect(options[0]).toBeDisabled();
      expect(options.length).toBeGreaterThan(1);
      for (const option of options.slice(1)) expect(option.value.startsWith(codePrefix)).toBe(true);

      pressConfirm(dialog, verb);

      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        lv('admin.decision.reason_required'),
      );
      expect(document.activeElement).toBe(select);
      expect(select).toHaveAttribute('aria-invalid', 'true');
      expect(puts()).toBe(0);
    },
  );

  it('requires the note for reject_other, then sends the reason with it (edge)', async () => {
    // T19
    routeFetch([
      { path: '/admin/drivers', body: twoPending },
      {
        method: 'PUT',
        path: `/admin/drivers/${DRIVER_A}/approval`,
        body: detail({ approvalStatus: 'rejected' }),
      },
      { path: '/admin/drivers', body: [twoPending[1]] },
    ]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    openDecision('Jānis Ozols', 'admin.action.reject');
    const dialog = dialogOf('admin.decision.title_reject', 'Jānis Ozols');
    chooseReason(dialog, 'reject_other');
    // The label says "required" once the code needs it.
    const note = within(dialog).getByLabelText(lv('admin.decision.note_driver_reads_label'));
    expect(note).toHaveAttribute('aria-required', 'true');

    pressConfirm(dialog, 'admin.action.reject');

    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      lv('admin.decision.note_required'),
    );
    expect(document.activeElement).toBe(note);
    expect(puts()).toBe(0);

    fireEvent.change(note, { target: { value: 'x' } });
    pressConfirm(dialog, 'admin.action.reject');

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls()).toContainEqual([
      'PUT',
      expect.stringContaining(`/admin/drivers/${DRIVER_A}/approval`),
      { decision: 'reject', reasonCode: 'reject_other', reasonText: 'x' },
    ]);
  });

  it('disables the confirm and marks it busy while the decision is in flight (edge)', async () => {
    // T20
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    routeFetch([
      { path: '/admin/drivers', body: twoPending },
      {
        method: 'PUT',
        path: `/admin/drivers/${DRIVER_A}/approval`,
        body: detail({ approvalStatus: 'approved' }),
        gate,
      },
      { path: '/admin/drivers', body: [twoPending[1]] },
    ]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    openDecision('Jānis Ozols', 'admin.action.approve');
    const dialog = dialogOf('admin.decision.title_approve', 'Jānis Ozols');
    chooseReason(dialog, 'approve_checks_passed');
    const confirm = pressConfirm(dialog, 'admin.action.approve');

    await vi.waitFor(() => expect(confirm).toBeDisabled());
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(confirm);
    expect(puts()).toBe(1);

    await act(async () => {
      release();
      await gate;
    });
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offline keeps the dialog open with the input and the retry (failure)', async () => {
    // T21
    routeFetch([
      { path: '/admin/drivers', body: twoPending },
      { method: 'PUT', path: `/admin/drivers/${DRIVER_A}/approval`, offline: true },
      {
        method: 'PUT',
        path: `/admin/drivers/${DRIVER_A}/approval`,
        body: detail({ approvalStatus: 'rejected' }),
      },
      { path: '/admin/drivers', body: [twoPending[1]] },
    ]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    openDecision('Jānis Ozols', 'admin.action.reject');
    const dialog = dialogOf('admin.decision.title_reject', 'Jānis Ozols');
    chooseReason(dialog, 'reject_other');
    const note = within(dialog).getByLabelText(lv('admin.decision.note_driver_reads_label'));
    fireEvent.change(note, { target: { value: 'Apdrošināšana beigusies' } });
    const confirm = pressConfirm(dialog, 'admin.action.reject');

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(dialog.isConnected).toBe(true);
    expect(within(dialog).getByLabelText(lv('admin.decision.reason'))).toHaveValue(
      'reject_other',
    );
    expect(note).toHaveValue('Apdrošināšana beigusies');
    expect(screen.getByRole('rowheader', { name: 'Jānis Ozols' })).toBeInTheDocument();
    await vi.waitFor(() => expect(confirm).toBeEnabled());

    // The same input, sent again once the network is back.
    fireEvent.click(confirm);
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls().filter(([m]) => m === 'PUT')).toEqual([
      ['PUT', expect.any(String), { decision: 'reject', reasonCode: 'reject_other', reasonText: 'Apdrošināšana beigusies' }],
      ['PUT', expect.any(String), { decision: 'reject', reasonCode: 'reject_other', reasonText: 'Apdrošināšana beigusies' }],
    ]);
  });

  it('on decision_not_allowed alerts inside the dialog and refetches the queue behind it (failure)', async () => {
    // T22: another admin decided Jānis first; the refetch no longer lists him.
    routeFetch([
      { path: '/admin/drivers', body: twoPending },
      {
        method: 'PUT',
        path: '/approval',
        status: 409,
        body: { message: 'decision_not_allowed', statusCode: 409 },
      },
      { path: '/admin/drivers', body: [twoPending[1]] },
    ]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    openDecision('Jānis Ozols', 'admin.action.approve');
    const dialog = dialogOf('admin.decision.title_approve', 'Jānis Ozols');
    chooseReason(dialog, 'approve_checks_passed');
    pressConfirm(dialog, 'admin.action.approve');

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      lv('admin.error.decision_not_allowed'),
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await vi.waitFor(() => expect(gets()).toBe(2));
    await vi.waitFor(() =>
      expect(screen.queryByRole('rowheader', { name: 'Jānis Ozols' })).toBeNull(),
    );
    expect(dialog.isConnected).toBe(true);

    // [Back]: the opener left with the row, so focus parks on the heading.
    fireEvent.click(within(dialog).getByRole('button', { name: lv('admin.decision.keep') }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: lv('admin.drivers.title') }),
    );
  });

  it('[Back] and Escape close without sending, focus back on the row button (edge)', async () => {
    // T23 (cancel half).
    routeFetch([{ path: '/admin/drivers', body: twoPending }]);
    renderList();
    await screen.findByRole('rowheader', { name: 'Jānis Ozols' });

    const opener = openDecision('Jānis Ozols', 'admin.action.approve');
    let dialog = dialogOf('admin.decision.title_approve', 'Jānis Ozols');
    chooseReason(dialog, 'approve_checks_passed');
    fireEvent.click(within(dialog).getByRole('button', { name: lv('admin.decision.keep') }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);

    openDecision('Jānis Ozols', 'admin.action.approve');
    dialog = dialogOf('admin.decision.title_approve', 'Jānis Ozols');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(puts()).toBe(0);
    expect(screen.getByRole('rowheader', { name: 'Jānis Ozols' })).toBeInTheDocument();
  });
});
