import { APPROVAL_REASON_LABEL_KEYS, formatMessage, type MessageKey } from '@taxi/shared';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriverDetail } from './driver-detail';
import {
  adminSession,
  calls,
  carrier,
  CARRIER_A,
  carrierCard,
  detail,
  DRIVER_A,
  routeFetch,
  SESSION_KEY,
  vehicle,
  VEHICLE_A,
  VEHICLE_B,
} from './test/fixtures';

// One router object, as Next's is (see driver-list.test.tsx).
const { router } = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const lv = (key: Parameters<typeof formatMessage>[1]) => formatMessage('lv', key);

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(adminSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const loaded = async () => {
  render(<DriverDetail id={DRIVER_A} backHref="/admin/drivers?approval=pending" />);
  await screen.findByRole('heading', { level: 1, name: 'Jānis Ozols' });
};

const lastBody = (method: string) =>
  calls().filter(([m]) => m === method).at(-1)?.[2];

/** The driver's own loads: each also reads the carriers, which these leave out (#323). */
const driverGets = () =>
  calls().filter(([m, url]) => m === 'GET' && String(url).includes('/admin/drivers'));

const dialogOf = (title: MessageKey) =>
  screen.getByRole('dialog', { name: formatMessage('lv', title, { name: 'Jānis Ozols' }) });
/** Focus first (jsdom's click does not move focus), so the dialog captures its opener. */
const open = (verb: MessageKey) => {
  const button = screen.getByRole('button', { name: lv(verb) });
  button.focus();
  fireEvent.click(button);
  return button;
};
const approveWithReason = () => {
  const dialog = dialogOf('admin.decision.title_approve');
  fireEvent.change(within(dialog).getByLabelText(lv('admin.decision.reason')), {
    target: { value: 'approve_checks_passed' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: lv('admin.action.approve') }));
  return dialog;
};

/** One recorded decision, about the driver or a car. */
const entry = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: `f0000000-0000-4000-8000-00000000000${n}`,
  decision: 'approve',
  reasonCode: 'approve_checks_passed',
  reasonText: null,
  actorName: 'Dina Ozola',
  decidedAt: '2026-12-20T10:05:00.000Z',
  ...overrides,
});

describe('DriverDetail — profile', () => {
  it('clears the commission override with «platform base» (edge)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'PATCH', path: `/admin/drivers/${DRIVER_A}`, body: detail() },
    ]);
    await loaded();

    fireEvent.click(
      screen.getByRole('checkbox', { name: lv('admin.driver.commission_platform_base') }),
    );
    fireEvent.click(
      within(screen.getByRole('form', { name: lv('admin.driver.profile') })).getByRole(
        'button',
        { name: lv('admin.action.save') },
      ),
    );

    expect(await screen.findByText(lv('admin.saved'))).toBeInTheDocument();
    // null, not absent: "use the platform base" is a decision the api stores.
    // Nothing else: only what the admin changed is sent (#312 M1).
    expect(lastBody('PATCH')).toEqual({ commissionPctOverride: null });
  });

  it('a name-only save leaves a never-answered female flag unsent (edge)', async () => {
    // The fixture's profile has no `isFemale`: the driver never answered, and
    // an unticked box on the admin's screen is not an answer (#312 M1).
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'PATCH', path: `/admin/drivers/${DRIVER_A}`, body: detail() },
    ]);
    await loaded();

    fireEvent.change(screen.getByLabelText(lv('admin.driver.display_name')), {
      target: { value: 'Jānis Bērziņš' },
    });
    fireEvent.click(
      within(screen.getByRole('form', { name: lv('admin.driver.profile') })).getByRole(
        'button',
        { name: lv('admin.action.save') },
      ),
    );

    await screen.findByText(lv('admin.saved'));
    expect(lastBody('PATCH')).toEqual({ displayName: 'Jānis Bērziņš' });
  });

  it('a save with nothing changed calls no api and says saved (edge)', async () => {
    routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail() }]);
    await loaded();

    fireEvent.click(
      within(screen.getByRole('form', { name: lv('admin.driver.profile') })).getByRole(
        'button',
        { name: lv('admin.action.save') },
      ),
    );

    expect(await screen.findByText(lv('admin.saved'))).toBeInTheDocument();
    expect(calls().filter(([m]) => m === 'PATCH')).toHaveLength(0);
  });

  it('sends a 0 % override and a changed name, LV comma accepted (expected)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'PATCH', path: `/admin/drivers/${DRIVER_A}`, body: detail() },
    ]);
    await loaded();

    fireEvent.change(screen.getByLabelText(lv('admin.driver.display_name')), {
      target: { value: '  Jānis O. ' },
    });
    fireEvent.change(
      screen.getByRole('textbox', { name: lv('admin.driver.commission_override') }),
      { target: { value: '0,0' } },
    );
    fireEvent.click(
      within(screen.getByRole('form', { name: lv('admin.driver.profile') })).getByRole(
        'button',
        { name: lv('admin.action.save') },
      ),
    );

    await screen.findByText(lv('admin.saved'));
    expect(lastBody('PATCH')).toEqual({
      displayName: 'Jānis O.',
      commissionPctOverride: 0,
    });
  });

  it('refuses an out-of-range override without calling the api (failure)', async () => {
    routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail() }]);
    await loaded();

    fireEvent.change(
      screen.getByRole('textbox', { name: lv('admin.driver.commission_override') }),
      { target: { value: '101' } },
    );
    fireEvent.click(
      within(screen.getByRole('form', { name: lv('admin.driver.profile') })).getByRole(
        'button',
        { name: lv('admin.action.save') },
      ),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.invalid_input'),
    );
    expect(calls().filter(([m]) => m === 'PATCH')).toHaveLength(0);
  });

  it('a second save sends only what changed since the first (edge)', async () => {
    // The first save is the new baseline: the name must not go out again
    // with a later commission change (#312 L6).
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'PATCH', path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'PATCH', path: `/admin/drivers/${DRIVER_A}`, body: detail() },
    ]);
    await loaded();
    const save = within(
      screen.getByRole('form', { name: lv('admin.driver.profile') }),
    ).getByRole('button', { name: lv('admin.action.save') });

    fireEvent.change(screen.getByLabelText(lv('admin.driver.display_name')), {
      target: { value: 'Jānis Bērziņš' },
    });
    fireEvent.click(save);
    await screen.findByText(lv('admin.saved'));
    fireEvent.change(
      screen.getByRole('textbox', { name: lv('admin.driver.commission_override') }),
      { target: { value: '10' } },
    );
    fireEvent.click(save);

    await vi.waitFor(() =>
      expect(calls().filter(([m]) => m === 'PATCH')).toHaveLength(2),
    );
    expect(lastBody('PATCH')).toEqual({ commissionPctOverride: 10 });
  });

  it('a failed save leaves the change to send again on retry (failure)', async () => {
    // The form is measured against what was last stored: a refused save
    // stored nothing, so the retry must still carry the name (#312 L6).
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'PATCH', path: `/admin/drivers/${DRIVER_A}`, status: 500 },
      { method: 'PATCH', path: `/admin/drivers/${DRIVER_A}`, body: detail() },
    ]);
    await loaded();
    const save = within(
      screen.getByRole('form', { name: lv('admin.driver.profile') }),
    ).getByRole('button', { name: lv('admin.action.save') });

    fireEvent.change(screen.getByLabelText(lv('admin.driver.display_name')), {
      target: { value: 'Jānis Bērziņš' },
    });
    fireEvent.click(save);
    await screen.findByRole('alert');
    fireEvent.click(save);

    await screen.findByText(lv('admin.saved'));
    const patches = calls().filter(([m]) => m === 'PATCH');
    expect(patches).toHaveLength(2);
    expect(patches[1]?.[2]).toEqual({ displayName: 'Jānis Bērziņš' });
  });

  it('keeps the last spoken language ticked (edge)', async () => {
    routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail() }]);
    await loaded();

    expect(screen.getByRole('checkbox', { name: lv('driver.lang.lv') })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: lv('driver.lang.ru') })).toBeEnabled();
  });
});

describe('DriverDetail — approval', () => {
  const approvalHeading = (status: MessageKey) =>
    screen.getByRole('heading', {
      level: 2,
      name: `${lv('admin.driver.approval')}: ${lv(status)}`,
    });

  it('offers an approved driver only suspend and reject (expected)', async () => {
    // T24
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ approvalStatus: 'approved' }) },
    ]);
    await loaded();

    const section = approvalHeading('admin.approval.approved').closest('section') as HTMLElement;
    expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual([
      lv('admin.action.suspend'),
      lv('admin.action.reject'),
    ]);
  });

  it('approves through the reason dialog and shows the new status (expected)', async () => {
    // T25
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PUT',
        path: '/approval',
        body: detail({ approvalStatus: 'approved' }),
      },
    ]);
    await loaded();

    open('admin.action.approve');
    approveWithReason();

    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: `${lv('admin.driver.approval')}: ${lv('admin.approval.approved')}`,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(lv('admin.saved'))).toBeInTheDocument();
    expect(lastBody('PUT')).toEqual({
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
      reasonText: null,
    });
  });

  it('moves focus to the approval heading when the chosen button goes (expected)', async () => {
    // T25. «Apstiprināt» is not offered to an approved driver, so the button
    // that opened the dialog leaves the page; focus must not fall to <body>
    // (#312 M3).
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PUT',
        path: '/approval',
        body: detail({ approvalStatus: 'approved' }),
      },
    ]);
    await loaded();
    const approve = open('admin.action.approve');

    approveWithReason();

    const heading = await screen.findByRole('heading', {
      level: 2,
      name: `${lv('admin.driver.approval')}: ${lv('admin.approval.approved')}`,
    });
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading).toHaveAttribute('id', 'approval-heading');
    expect(approve.isConnected).toBe(false);
  });

  it('[Back] closes the dialog, sends nothing, focus back on the opening button (edge)', async () => {
    // T25
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ approvalStatus: 'approved' }) },
    ]);
    await loaded();
    const suspend = open('admin.action.suspend');
    const dialog = dialogOf('admin.decision.title_suspend');

    // The dialog's Back, not the page's Back link.
    fireEvent.click(within(dialog).getByRole('button', { name: lv('admin.decision.keep') }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(suspend);
    expect(calls().filter(([m]) => m === 'PUT')).toHaveLength(0);
    expect(approvalHeading('admin.approval.approved')).toBeInTheDocument();
  });

  it('on decision_not_allowed alerts inside the dialog and refetches the real status (failure)', async () => {
    // T26: another admin approved Jānis while this page was open.
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PUT',
        path: '/approval',
        status: 409,
        body: { message: 'decision_not_allowed', statusCode: 409 },
      },
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ approvalStatus: 'approved' }) },
    ]);
    await loaded();

    open('admin.action.approve');
    const dialog = approveWithReason();

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      lv('admin.error.decision_not_allowed'),
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await vi.waitFor(() =>
      expect(driverGets()).toHaveLength(2),
    );
    expect(await screen.findByRole('heading', {
      level: 2,
      name: `${lv('admin.driver.approval')}: ${lv('admin.approval.approved')}`,
    })).toBeInTheDocument();
    expect(dialog.isConnected).toBe(true);
  });

  it.each([
    [
      'suspend_other',
      'approved',
      'admin.action.suspend',
      'admin.decision.title_suspend',
      'Piezīme (obligāta, šoferis to lasīs)',
    ],
    [
      'approve_other',
      'pending',
      'admin.action.approve',
      'admin.decision.title_approve',
      'Piezīme (obligāta)',
    ],
  ] as const)(
    'T22 (#322): choosing %s for a driver who is %s labels the note with who reads it (expected)',
    async (code, approvalStatus, verb, title, label) => {
      routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail({ approvalStatus }) }]);
      await loaded();

      open(verb);
      const dialog = dialogOf(title);
      fireEvent.change(within(dialog).getByLabelText(lv('admin.decision.reason')), {
        target: { value: code },
      });

      // The exact label: a string matcher does not match a longer one.
      expect(within(dialog).getByLabelText(label)).toHaveAttribute('aria-required', 'true');
    },
  );

  /** Approve answers 409 carrier_licence_expired, then the retry succeeds. */
  const refusedThenRetried = () =>
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PUT',
        path: '/approval',
        status: 409,
        body: { message: 'carrier_licence_expired', statusCode: 409 },
      },
      { method: 'PUT', path: '/approval', body: detail({ approvalStatus: 'approved' }) },
    ]);

  it('licence gate T13 (#319): a carrier_licence_expired 409 shows the catalog text in the page language (LV), announced, and the admin can retry (failure → expected)', async () => {
    refusedThenRetried();
    await loaded();

    open('admin.action.approve');
    const dialog = approveWithReason();

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(lv('admin.error.carrier_licence_expired'));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    // Nothing changed on the page: still pending, no refetch.
    expect(driverGets()).toHaveLength(1);
    const confirm = within(dialog).getByRole('button', { name: lv('admin.action.approve') });
    expect(confirm).toBeEnabled();

    // The reason is still chosen: one more click retries.
    fireEvent.click(confirm);
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: `${lv('admin.driver.approval')}: ${lv('admin.approval.approved')}`,
      }),
    ).toBeInTheDocument();
    expect(calls().filter(([m]) => m === 'PUT')).toHaveLength(2);
  });
});

describe('DriverDetail — decision history', () => {
  const byName = { name: lv('admin.history.title') };
  const historyList = () => screen.getByRole('list', byName);
  const items = () => within(historyList()).getAllByRole('listitem');
  const expectNoHistory = () => {
    expect(screen.queryByRole('list', byName)).toBeNull();
    expect(screen.queryByRole('heading', byName)).toBeNull();
  };

  it('H8: shows what was decided, why, by whom and when in Riga time, in that order (expected)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ decisions: [entry(1)] }) },
    ]);
    await loaded();

    expect(items()).toHaveLength(1);
    // Exactly these four: no empty line for the missing note.
    expect(Array.from(items()[0]!.children).map((part) => part.textContent)).toEqual([
      lv('admin.history.decision_approve'),
      lv(APPROVAL_REASON_LABEL_KEYS.approve_checks_passed),
      'Dina Ozola',
      '20.12.26 12:05',
    ]);
    const time = within(items()[0]!).getByText('20.12.26 12:05');
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('datetime', '2026-12-20T10:05:00.000Z');
  });

  it('H9: a decision made here tops the list, below the buttons, without a refetch (expected)', async () => {
    const older = entry(1, {
      decision: 'reject',
      reasonCode: 'reject_documents_missing',
    });
    routeFetch([
      {
        path: `/admin/drivers/${DRIVER_A}`,
        body: detail({ approvalStatus: 'rejected', decisions: [older] }),
      },
      {
        method: 'PUT',
        path: '/approval',
        body: detail({ approvalStatus: 'approved', decisions: [entry(2), older] }),
      },
    ]);
    await loaded();
    expect(items()).toHaveLength(1);

    open('admin.action.approve');
    approveWithReason();

    // Shown only once the decision has settled, so a refetch would be counted.
    await screen.findByText(lv('admin.saved'));
    expect(items()).toHaveLength(2);
    expect(items()[0]).toHaveTextContent(lv('admin.history.decision_approve'));
    expect(items()[1]).toHaveTextContent(lv('admin.history.decision_reject'));
    expect(driverGets()).toHaveLength(1);
    for (const verb of ['admin.action.suspend', 'admin.action.reject'] as const) {
      const button = screen.getByRole('button', { name: lv(verb) });
      expect(
        button.compareDocumentPosition(historyList()) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('H10: keeps the order the api sent, whatever the times say, and shows the note (edge)', async () => {
    routeFetch([
      {
        path: `/admin/drivers/${DRIVER_A}`,
        body: detail({
          approvalStatus: 'approved',
          decisions: [
            entry(2, {
              decision: 'reinstate',
              reasonCode: 'reinstate_issue_resolved',
              decidedAt: '2026-12-20T09:00:00.000Z',
            }),
            entry(1, {
              decision: 'suspend',
              reasonCode: 'suspend_safety_concern',
              reasonText: 'Sūdzība',
              decidedAt: '2026-12-20T10:00:00.000Z',
            }),
          ],
        }),
      },
    ]);
    await loaded();

    expect(items()).toHaveLength(2);
    expect(items()[0]).toHaveTextContent(lv('admin.history.decision_reinstate'));
    expect(items()[0]).not.toHaveTextContent('Sūdzība');
    expect(items()[1]).toHaveTextContent(lv('admin.history.decision_suspend'));
    expect(within(items()[1]!).getByText('Sūdzība')).toBeInTheDocument();
  });

  it('H11: says so when no decision is recorded, with no list (edge)', async () => {
    routeFetch([
      {
        path: `/admin/drivers/${DRIVER_A}`,
        body: detail({ approvalStatus: 'approved', decisions: [] }),
      },
    ]);
    await loaded();

    expect(screen.getByText(lv('admin.history.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('list', byName)).toBeNull();
  });

  it('H12: says the admin has no name rather than leaving a gap (edge)', async () => {
    routeFetch([
      {
        path: `/admin/drivers/${DRIVER_A}`,
        body: detail({ decisions: [entry(1, { actorName: null })] }),
      },
    ]);
    await loaded();

    expect(
      within(items()[0]!).getByText(lv('admin.history.no_actor_name')),
    ).toBeInTheDocument();
  });

  it.each([
    ['with no display name', null],
    ['with a display name', 'Jānis Ozols'],
  ])(
    'T21 (#322): a review request %s is shown as the driver’s (expected)',
    async (_label, actorName) => {
      const request = entry(2, {
        decision: 'review_requested',
        reasonCode: 'review_requested_by_subject',
        actorName,
      });
      const suspension = entry(1, {
        decision: 'suspend',
        reasonCode: 'suspend_safety_concern',
      });
      routeFetch([
        {
          path: `/admin/drivers/${DRIVER_A}`,
          body: detail({ approvalStatus: 'suspended', decisions: [request, suspension] }),
        },
      ]);
      await loaded();

      expect(items()).toHaveLength(2);
      // All of the entry's lines, so neither the name nor «Administrators bez
      // vārda» can stand beside «Šoferis».
      const lines = Array.from(items()[0]!.children).map((part) => part.textContent);
      expect(lines).toHaveLength(4);
      expect(lines[2]).toBe('Šoferis');
      expect(items()[0]).not.toHaveTextContent('Administrators bez vārda');
      expect(items()[0]).not.toHaveTextContent('Jānis Ozols');
      // The admin's entry beside it still names the admin.
      expect(within(items()[1]!).getByText('Dina Ozola')).toBeInTheDocument();
      expect(items()[1]).not.toHaveTextContent('Šoferis');
    },
  );

  it('H13: shows no history while the driver is loading (edge)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ decisions: [entry(1)] }), gate },
    ]);
    render(<DriverDetail id={DRIVER_A} backHref="/admin/drivers?approval=pending" />);

    expect(screen.getByText(lv('console.loading'))).toBeInTheDocument();
    expectNoHistory();

    release();
    expect(await screen.findByRole('list', byName)).toBeInTheDocument();
  });

  it.each([
    ['a 500', { status: 500 }, 'admin.error.generic'],
    ['no network', { offline: true }, 'admin.error.offline'],
  ] as const)(
    'H14: a load that fails with %s alerts and shows no history (failure)',
    async (_label, answer, key) => {
      routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, ...answer }]);
      render(<DriverDetail id={DRIVER_A} backHref="/admin/drivers?approval=pending" />);

      expect(await screen.findByRole('alert')).toHaveTextContent(lv(key));
      expectNoHistory();
    },
  );

  it('H15: a refetch that fails after a refused decision takes the old history away (failure)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ decisions: [entry(1)] }) },
      {
        method: 'PUT',
        path: '/approval',
        status: 409,
        body: { message: 'decision_not_allowed', statusCode: 409 },
      },
      { path: `/admin/drivers/${DRIVER_A}`, offline: true },
    ]);
    await loaded();
    expect(historyList()).toBeInTheDocument();

    open('admin.action.approve');
    approveWithReason();

    // By text: the dialog's own alert may come first.
    expect(await screen.findByText(lv('admin.error.offline'))).toBeInTheDocument();
    expectNoHistory();
  });
});

describe('DriverDetail — vehicles', () => {
  it('sets the category, which only the admin can (expected)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, category: 'limo' },
      },
    ]);
    await loaded();
    const car = screen.getByRole('form', { name: 'AB-1234' });

    fireEvent.change(within(car).getByLabelText(lv('admin.vehicle.category')), {
      target: { value: 'limo' },
    });
    fireEvent.click(within(car).getByRole('button', { name: lv('admin.action.save') }));

    await within(car).findByText(lv('admin.saved'));
    // The category alone: an unchanged plate is not written back over one the
    // driver may have changed since this page loaded (#312 M1).
    expect(lastBody('PATCH')).toEqual({ category: 'limo' });
  });

  it('stores a typed plate as the driver app does: no spaces, upper case (edge)', async () => {
    // `ab 1234` would otherwise slip past the `upper(plate)` unique index
    // beside an `AB1234` (#312 M2).
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, plate: 'AB1234' },
      },
    ]);
    await loaded();
    const car = screen.getByRole('form', { name: 'AB-1234' });
    const plate = within(car).getByLabelText(lv('admin.vehicle.plate'));

    fireEvent.change(plate, { target: { value: 'ab 1234' } });
    fireEvent.click(within(car).getByRole('button', { name: lv('admin.action.save') }));

    await within(car).findByText(lv('admin.saved'));
    expect(lastBody('PATCH')).toEqual({ plate: 'AB1234' });
    expect(plate).toHaveValue('AB1234');
  });

  it('a category save after a plate save sends the category alone (edge)', async () => {
    // After a save the stored plate is the new baseline; measuring against
    // the page-load plate would write it back on every later save (#312 L6).
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, plate: 'XY9999' },
      },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, plate: 'XY9999', category: 'limo' },
      },
    ]);
    await loaded();
    const car = screen.getByRole('form', { name: 'AB-1234' });
    const save = within(car).getByRole('button', { name: lv('admin.action.save') });

    fireEvent.change(within(car).getByLabelText(lv('admin.vehicle.plate')), {
      target: { value: 'XY9999' },
    });
    fireEvent.click(save);
    await within(car).findByText(lv('admin.saved'));
    fireEvent.change(within(car).getByLabelText(lv('admin.vehicle.category')), {
      target: { value: 'limo' },
    });
    fireEvent.click(save);

    await vi.waitFor(() =>
      expect(calls().filter(([m]) => m === 'PATCH')).toHaveLength(2),
    );
    expect(lastBody('PATCH')).toEqual({ category: 'limo' });
  });

  it('a failed car save leaves the change to send again on retry (failure)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'PATCH', path: `/admin/vehicles/${VEHICLE_A}`, status: 500 },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, category: 'limo' },
      },
    ]);
    await loaded();
    const car = screen.getByRole('form', { name: 'AB-1234' });
    const save = within(car).getByRole('button', { name: lv('admin.action.save') });

    fireEvent.change(within(car).getByLabelText(lv('admin.vehicle.category')), {
      target: { value: 'limo' },
    });
    fireEvent.click(save);
    await within(car).findByRole('alert');
    fireEvent.click(save);

    await within(car).findByText(lv('admin.saved'));
    const patches = calls().filter(([m]) => m === 'PATCH');
    expect(patches).toHaveLength(2);
    expect(patches[1]?.[2]).toEqual({ category: 'limo' });
  });

  it('keeps a plate typed while a category save is in flight (edge)', async () => {
    // The inputs stay editable during a save; a save that sent no plate has
    // no stored plate to put back in the field (#312 L5).
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, category: 'limo' },
      },
    ]);
    const routed = vi.mocked(fetch).getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') await held;
      return routed(input, init);
    });
    await loaded();
    const car = screen.getByRole('form', { name: 'AB-1234' });
    const plate = within(car).getByLabelText(lv('admin.vehicle.plate'));

    fireEvent.change(within(car).getByLabelText(lv('admin.vehicle.category')), {
      target: { value: 'limo' },
    });
    fireEvent.click(within(car).getByRole('button', { name: lv('admin.action.save') }));
    await vi.waitFor(() =>
      expect(calls().filter(([m]) => m === 'PATCH')).toHaveLength(1),
    );
    fireEvent.change(plate, { target: { value: 'XY9999' } });
    release();

    await within(car).findByText(lv('admin.saved'));
    expect(plate).toHaveValue('XY9999');
  });

  it('retires after confirming, then reloads the driver (expected, #316)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { method: 'POST', path: `/admin/vehicles/${VEHICLE_A}/retire`, status: 204 },
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [] }) },
    ]);
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: lv('admin.vehicle.delete') }));
    const dialog = screen.getByRole('dialog', {
      name: formatMessage('lv', 'admin.vehicle.delete_confirm', { plate: 'AB-1234' }),
    });
    // Nothing is retired until the confirm.
    expect(calls().filter(([m]) => m === 'POST')).toHaveLength(0);
    fireEvent.click(
      within(dialog).getByRole('button', { name: lv('admin.vehicle.delete') }),
    );

    expect(await screen.findByText(lv('admin.drivers.no_vehicles'))).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: 'Jānis Ozols' }),
      ),
    );
  });

  it('keeps the car and alerts when the driver is on a ride (failure)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'POST',
        path: `/admin/vehicles/${VEHICLE_A}/retire`,
        status: 409,
        body: { message: 'driver_on_ride', statusCode: 409 },
      },
    ]);
    await loaded();

    fireEvent.click(screen.getByRole('button', { name: lv('admin.vehicle.delete') }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: lv('admin.vehicle.delete'),
      }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.driver_on_ride'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('form', { name: 'AB-1234' })).toBeInTheDocument();
  });
});

describe('DriverDetail — vehicle approval (#323)', () => {
  const approvalPath = `/admin/vehicles/${VEHICLE_A}/approval`;
  const rejection = entry(1, { decision: 'reject', reasonCode: 'reject_documents_missing' });
  const approval = entry(2);
  const byCarrier = { ...vehicle, licenceCard: carrierCard };

  const car = (plate = 'AB-1234') => within(screen.getByRole('form', { name: plate }));
  const carHeading = (status: string, plate = 'AB-1234') =>
    screen.findByRole('heading', { level: 3, name: `Auto ${plate} apstiprinājums: ${status}` });
  const decisionButtons = (plate = 'AB-1234') =>
    car(plate)
      .queryAllByRole('button', { name: new RegExp(`auto ${plate}$`) })
      .map((b) => b.textContent);
  /** Focus first, as `open` does, so the dialog captures its opener. */
  const openFor = (name: string) => {
    const button = screen.getByRole('button', { name });
    button.focus();
    fireEvent.click(button);
    return { button, dialog: screen.getByRole('dialog', { name }) };
  };
  const chooseReason = (dialog: HTMLElement, code: string) =>
    fireEvent.change(within(dialog).getByLabelText('Iemesls'), { target: { value: code } });
  const approveCar = () => {
    const opened = openFor('Apstiprināt auto AB-1234');
    chooseReason(opened.dialog, 'approve_checks_passed');
    fireEvent.click(within(opened.dialog).getByRole('button', { name: 'Apstiprināt' }));
    return opened;
  };
  const change = (label: string, value: string) =>
    fireEvent.change(car().getByLabelText(label), { target: { value } });
  const saveCar = () => fireEvent.click(car().getByRole('button', { name: 'Saglabāt' }));
  /** The labels of the fields marked as refused, in form order. */
  const markedFields = () =>
    Array.from(
      screen.getByRole('form', { name: 'AB-1234' }).querySelectorAll('[aria-invalid="true"]'),
      (field) => field.closest('label')?.textContent,
    );
  const patchBodies = () =>
    calls().filter(([m]) => m === 'PATCH').map(([, , body]) => body);

  it('T70: a carrier-entered card with no decision waits for one, and both are offered (expected)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byCarrier] }) },
    ]);
    await loaded();

    expect(await carHeading('Gaida apstiprinājumu')).toBeInTheDocument();
    expect(decisionButtons()).toEqual(['Apstiprināt auto AB-1234', 'Noraidīt auto AB-1234']);
    expect(car().getByText(lv('admin.vehicle.card_by_carrier'))).toBeInTheDocument();
    expect(car().queryByRole('heading', { name: /vēsture/ })).toBeNull();
    expect(car().queryByRole('list')).toBeNull();
  });

  it('T71: says what a decision does for a card no carrier entered, and when there is no card (edge)', async () => {
    const byAdmin = {
      ...vehicle,
      licenceCard: { ...carrierCard, verifiedBy: 'admin_document_check' },
      decisions: [approval],
    };
    const noCard = { ...vehicle, id: VEHICLE_B, plate: 'CD-5678', licenceCard: null };
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byAdmin, noCard] }) },
    ]);
    await loaded();

    expect(car().getByText(lv('admin.vehicle.card_not_by_carrier'))).toBeInTheDocument();
    expect(decisionButtons()).toEqual(['Noraidīt auto AB-1234']);
    expect(car('CD-5678').getByText(lv('admin.vehicle.card_none'))).toBeInTheDocument();
  });

  it('T72: approving a car changes that car alone, focuses its status and tops its history (expected)', async () => {
    const other = { ...byCarrier, id: VEHICLE_B, plate: 'CD-5678' };
    routeFetch([
      {
        path: `/admin/drivers/${DRIVER_A}`,
        body: detail({ vehicles: [{ ...byCarrier, decisions: [rejection] }, other] }),
      },
      {
        method: 'PUT',
        path: approvalPath,
        body: { ...byCarrier, decisions: [approval, rejection] },
      },
    ]);
    await loaded();

    const { button } = approveCar();

    const heading = await carHeading('Apstiprināts');
    // The button that opened the dialog is no longer offered; focus must not
    // fall to <body> or the page's top.
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    expect(button.isConnected).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    const puts = calls().filter(([m]) => m === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0]?.[1]).toMatch(new RegExp(`${approvalPath}$`));
    expect(puts[0]?.[2]).toEqual({
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
      reasonText: null,
    });
    const history = car().getByRole('list', { name: 'Auto AB-1234 lēmumu vēsture' });
    expect(
      within(history)
        .getAllByRole('listitem')
        .map((item) => item.querySelector('strong')?.textContent),
    ).toEqual(['Apstiprināts', 'Noraidīts']);
    // The other car and the driver keep their own status.
    expect(await carHeading('Gaida apstiprinājumu', 'CD-5678')).toBeInTheDocument();
    expect(decisionButtons('CD-5678')).toEqual([
      'Apstiprināt auto CD-5678',
      'Noraidīt auto CD-5678',
    ]);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Apstiprinājums: Gaida apstiprinājumu' }),
    ).toBeInTheDocument();
    expect(driverGets()).toHaveLength(1);
  });

  it('T73: on decision_not_allowed alerts inside the dialog and shows the refetched car (failure)', async () => {
    // Another admin approved the car while this page was open.
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byCarrier] }) },
      {
        method: 'PUT',
        path: approvalPath,
        status: 409,
        body: { message: 'decision_not_allowed', statusCode: 409 },
      },
      {
        path: `/admin/drivers/${DRIVER_A}`,
        body: detail({ vehicles: [{ ...byCarrier, decisions: [approval] }] }),
      },
    ]);
    await loaded();

    const { dialog } = approveCar();

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      lv('admin.error.decision_not_allowed'),
    );
    expect(await carHeading('Apstiprināts')).toBeInTheDocument();
    expect(decisionButtons()).toEqual(['Noraidīt auto AB-1234']);
    expect(dialog.isConnected).toBe(true);
    expect(driverGets()).toHaveLength(2);
  });

  it('T74: only the required note of rejecting a car with a carrier says the carrier reads it (edge)', async () => {
    // The car's carrier is shown a rejection's required note (#323); nobody is
    // shown an approval's, or any note on a car with no carrier.
    const linked = { ...byCarrier, carrierId: CARRIER_A };
    const unlinked = { ...vehicle, id: VEHICLE_B, plate: 'CD-5678', carrierId: null };
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [linked, unlinked] }) },
    ]);
    await loaded();

    // Finds the dialog by its title, «Noraidīt auto AB-1234».
    const { dialog } = openFor('Noraidīt auto AB-1234');
    chooseReason(dialog, 'reject_other');

    // The exact label: a string matcher does not match a longer one.
    expect(
      within(dialog).getByLabelText(lv('admin.decision.note_carrier_reads_label')),
    ).toHaveAttribute('aria-required', 'true');
    fireEvent.click(within(dialog).getByRole('button', { name: lv('admin.decision.keep') }));

    const { dialog: approving } = openFor('Apstiprināt auto AB-1234');
    chooseReason(approving, 'approve_other');

    expect(
      within(approving).getByLabelText(lv('admin.decision.note_required_label')),
    ).toHaveAttribute('aria-required', 'true');
    fireEvent.click(within(approving).getByRole('button', { name: lv('admin.decision.keep') }));

    const { dialog: noCarrier } = openFor('Noraidīt auto CD-5678');
    chooseReason(noCarrier, 'reject_other');

    expect(
      within(noCarrier).getByLabelText(lv('admin.decision.note_required_label')),
    ).toHaveAttribute('aria-required', 'true');
  });

  it('T75: links the car to a carrier, then unlinks it with null (expected)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      { path: '/admin/carriers', body: [carrier] },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, carrierId: CARRIER_A },
      },
      { method: 'PATCH', path: `/admin/vehicles/${VEHICLE_A}`, body: vehicle },
    ]);
    await loaded();
    const select = car().getByLabelText('Pārvadātājs');
    expect(
      within(select).getAllByRole('option').map((option) => option.textContent),
    ).toEqual(['Nav piesaistīts', 'SIA Testa Taksi (40000000001)']);

    change('Pārvadātājs', CARRIER_A);
    saveCar();
    await car().findByText('Saglabāts');
    expect(patchBodies()).toEqual([{ carrierId: CARRIER_A }]);

    change('Pārvadātājs', '');
    saveCar();
    await vi.waitFor(() => expect(patchBodies()).toHaveLength(2));
    expect(lastBody('PATCH')).toEqual({ carrierId: null });
  });

  it('T76: sets the licence card, then clears it with null (expected)', async () => {
    const card = { number: 'LK-002', expiresOn: '2028-06-30', documentRef: 'DOC-2' };
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, licenceCard: { ...card, verifiedBy: 'admin_document_check' } },
      },
      { method: 'PATCH', path: `/admin/vehicles/${VEHICLE_A}`, body: vehicle },
    ]);
    await loaded();

    change('Licences kartītes numurs', card.number);
    change('Licences kartīte derīga līdz', card.expiresOn);
    change('Licences kartītes dokumenta atsauce', card.documentRef);
    saveCar();
    await car().findByText('Saglabāts');
    // The plate the card was filled in for, so the api can refuse a stale one.
    expect(patchBodies()).toEqual([
      { licenceCard: { ...card, expectedPlate: 'AB-1234' } },
    ]);

    change('Licences kartītes numurs', '');
    change('Licences kartīte derīga līdz', '');
    change('Licences kartītes dokumenta atsauce', '');
    saveCar();
    await vi.waitFor(() => expect(patchBodies()).toHaveLength(2));
    expect(lastBody('PATCH')).toEqual({ licenceCard: null });
  });

  it('sends the whole licence card when one part of it changes (edge)', async () => {
    const renewed = { number: 'LK-001', expiresOn: '2028-06-30', documentRef: 'DOC-1' };
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byCarrier] }) },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, licenceCard: { ...renewed, verifiedBy: 'admin_document_check' } },
      },
    ]);
    await loaded();

    change('Licences kartīte derīga līdz', '2028-06-30');
    saveCar();

    await car().findByText('Saglabāts');
    // No `verifiedBy`: the api stamps it.
    expect(lastBody('PATCH')).toEqual({
      licenceCard: { ...renewed, expectedPlate: 'AB-1234' },
    });
  });

  it('T102: a card saved after a new plate goes with that plate, and plate_changed keeps the typed card (failure)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byCarrier] }) },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...byCarrier, plate: 'XY9999' },
      },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        status: 409,
        body: { message: 'plate_changed', statusCode: 409 },
      },
    ]);
    await loaded();
    // Held, not found again: the form is named by its plate, which changes.
    const editor = within(screen.getByRole('form', { name: 'AB-1234' }));
    const save = () =>
      fireEvent.click(editor.getByRole('button', { name: lv('admin.action.save') }));
    const card = {
      'admin.vehicle.card_number': 'LK-002',
      'admin.vehicle.card_expires': '2028-06-30',
      'admin.vehicle.card_document': 'DOC-2',
    } as const;
    const cardEntries = Object.entries(card) as [keyof typeof card, string][];

    // As typed: the plate the card goes with is the stored form of it.
    fireEvent.change(editor.getByLabelText(lv('admin.vehicle.plate')), {
      target: { value: 'xy 9999' },
    });
    save();
    await editor.findByText(lv('admin.saved'));
    expect(patchBodies()).toEqual([{ plate: 'XY9999' }]);

    for (const [label, value] of cardEntries)
      fireEvent.change(editor.getByLabelText(lv(label)), { target: { value } });
    save();

    expect(await editor.findByRole('alert')).toHaveTextContent(
      lv('admin.error.plate_changed'),
    );
    expect(patchBodies()).toHaveLength(2);
    expect(lastBody('PATCH')).toEqual({
      licenceCard: {
        number: 'LK-002',
        expiresOn: '2028-06-30',
        documentRef: 'DOC-2',
        expectedPlate: 'XY9999',
      },
    });
    for (const [label, value] of cardEntries)
      expect(editor.getByLabelText(lv(label))).toHaveValue(value);
  });

  it('T103: a card goes with the plate the form was filled with, not the one a refetch brought (failure)', async () => {
    // The driver changed the plate, which cleared the card, while this page was
    // open. Sent with the new plate, the old plate's card would be stored on it.
    const moved = { ...vehicle, plate: 'CD-5678', licenceCard: null, decisions: [approval] };
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byCarrier] }) },
      {
        method: 'PUT',
        path: approvalPath,
        status: 409,
        body: { message: 'decision_not_allowed', statusCode: 409 },
      },
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [moved] }) },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        status: 409,
        body: { message: 'plate_changed', statusCode: 409 },
      },
    ]);
    await loaded();
    const form = screen.getByRole('form', { name: 'AB-1234' });
    const editor = within(form);

    const { dialog } = approveCar();
    // The refetched car is on the page, in the same form, still filled as before.
    expect(await carHeading('Apstiprināts', 'CD-5678')).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'CD-5678' })).toBe(form);
    expect(editor.getByLabelText(lv('admin.vehicle.plate'))).toHaveValue('AB-1234');
    expect(editor.getByLabelText(lv('admin.vehicle.card_number'))).toHaveValue(
      carrierCard.number,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: lv('admin.decision.keep') }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.change(editor.getByLabelText(lv('admin.vehicle.card_expires')), {
      target: { value: '2028-06-30' },
    });
    fireEvent.click(editor.getByRole('button', { name: lv('admin.action.save') }));

    expect(await editor.findByRole('alert')).toHaveTextContent(
      lv('admin.error.plate_changed'),
    );
    expect(patchBodies()).toEqual([
      {
        licenceCard: {
          number: carrierCard.number,
          expiresOn: '2028-06-30',
          documentRef: carrierCard.documentRef,
          expectedPlate: 'AB-1234',
        },
      },
    ]);
  });

  it('T77: a category save does not send the carrier’s licence card (edge)', async () => {
    // Sent, the api would stamp the carrier's card as checked by an admin.
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byCarrier] }) },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...byCarrier, category: 'limo' },
      },
    ]);
    await loaded();

    change('Kategorija', 'limo');
    saveCar();

    await car().findByText('Saglabāts');
    expect(lastBody('PATCH')).toEqual({ category: 'limo' });
  });

  it('T78: refuses a card with only its number, without calling the api (failure)', async () => {
    routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail() }]);
    await loaded();

    change('Licences kartītes numurs', 'LK-002');
    saveCar();

    // That message alone: nothing else is wrong.
    expect((await car().findByRole('alert')).textContent).toBe(lv('admin.vehicle.card_incomplete'));
    expect(markedFields()).toEqual(['Licences kartīte derīga līdz', 'Licences kartītes dokumenta atsauce']);
    expect(patchBodies()).toHaveLength(0);
  });

  it('refuses a stored card with its number emptied, without calling the api (failure)', async () => {
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [byCarrier] }) },
    ]);
    await loaded();

    change('Licences kartītes numurs', '');
    saveCar();

    expect(await car().findByRole('alert')).toHaveTextContent(lv('admin.vehicle.card_incomplete'));
    expect(markedFields()).toEqual(['Licences kartītes numurs']);

    // Put back, the card is as stored: nothing to send and nothing marked.
    change('Licences kartītes numurs', carrierCard.number);
    saveCar();
    await car().findByText('Saglabāts');
    expect(markedFields()).toEqual([]);
    expect(patchBodies()).toHaveLength(0);
  });

  it('T79: a carriers list that fails offline is an error with a retry, not an empty list (failure)', async () => {
    // Shown as empty, this linked car would read «Nav piesaistīts».
    const body = detail({ vehicles: [{ ...vehicle, carrierId: CARRIER_A }] });
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body },
      { path: '/admin/carriers', offline: true },
      { path: `/admin/drivers/${DRIVER_A}`, body },
      { path: '/admin/carriers', body: [carrier] },
    ]);
    render(<DriverDetail id={DRIVER_A} backHref="/admin/drivers?approval=pending" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(screen.queryByRole('form', { name: 'AB-1234' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Mēģināt vēlreiz' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Jānis Ozols' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(car().getByLabelText('Pārvadātājs')).toHaveDisplayValue(
      'SIA Testa Taksi (40000000001)',
    );
  });

  it('T81: a part-filled card and another invalid field are both reported at once (failure)', async () => {
    routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail() }]);
    await loaded();

    change('Licences kartītes numurs', 'LK-002');
    change(lv('admin.vehicle.year'), 'abc');
    saveCar();

    const alert = await car().findByRole('alert');
    expect(alert).toHaveTextContent(lv('admin.vehicle.card_incomplete'));
    expect(alert).toHaveTextContent(lv('admin.error.invalid_input'));
    expect(patchBodies()).toHaveLength(0);
  });

  it('T82: Save keeps the keyboard focus while it runs and ignores a second press (edge)', async () => {
    let answer = () => {};
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, body: detail() },
      {
        method: 'PATCH',
        path: `/admin/vehicles/${VEHICLE_A}`,
        body: { ...vehicle, category: 'limo' },
        gate,
      },
    ]);
    await loaded();
    const save = car().getByRole('button', { name: 'Saglabāt' });
    save.focus();

    change('Kategorija', 'limo');
    saveCar();
    await vi.waitFor(() => expect(save).toHaveAttribute('aria-busy', 'true'));
    // A disabled button loses the focus in a browser; jsdom keeps it there.
    expect(save).toBeEnabled();
    // Settled before the check: a refused second press would show its error now.
    await act(async () => saveCar());
    expect(car().queryByRole('alert')).toBeNull();

    answer();
    await car().findByText('Saglabāts');
    expect(save).toHaveAttribute('aria-busy', 'false');
    expect(save).toHaveFocus();
    expect(car().queryByRole('alert')).toBeNull();
    expect(patchBodies()).toEqual([{ category: 'limo' }]);
  });
});

describe('DriverDetail — load', () => {
  it('says the driver was not found on a 404 (failure)', async () => {
    routeFetch([
      {
        path: `/admin/drivers/${DRIVER_A}`,
        status: 404,
        body: { message: 'driver_not_found', statusCode: 404 },
      },
    ]);
    render(<DriverDetail id={DRIVER_A} backHref="/admin/drivers?approval=pending" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.driver_not_found'),
    );
  });

  it('says not found for an id that is not a uuid, without calling the api (failure)', async () => {
    // A truncated `?id=` link: the api would answer 400 `validation_failed`,
    // a generic error with a Retry that can never work (#312 L1).
    routeFetch([]);
    render(<DriverDetail id="d0000000-0000" backHref="/admin/drivers?approval=pending" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.driver_not_found'),
    );
    expect(calls()).toHaveLength(0);
  });
});
