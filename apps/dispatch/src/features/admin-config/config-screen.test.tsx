import { formatMessage, PLATFORM_CONFIG_INT_MAX, type MessageKey } from '@taxi/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adminSession,
  calls,
  routeFetch,
  SESSION_KEY,
} from '../admin-drivers/test/fixtures';
import { ConfigScreen } from './index';

// ONE router object, as Next's is: the load effect depends on it.
const { router, replace } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, push: vi.fn() } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const lv = (key: MessageKey, params?: Record<string, string | number>) =>
  formatMessage('lv', key, params);

const PATH = '/admin/platform-config';

/** The nine settings. No value is a schema default, and no two are alike. */
const settings = {
  commissionPct: 15,
  hourlyGuaranteeCents: 1200,
  weeklyGuaranteeCents: 50000,
  driverDebtLimitCents: 4000,
  defaultDispatchMode: 'geozone_queue',
  offerTimeoutSeconds: 25,
  unclaimedAlertSeconds: 75,
  noDriverFoundSeconds: 700,
  dispatchPhone: '+37120000001',
};
const row = {
  id: 'a0000000-0000-4000-8000-00000000000a',
  cityId: 'b0000000-0000-4000-8000-00000000000b',
  ...settings,
  complaintsEmail: 'sudzibas@example.invalid',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

type FieldKey =
  | 'admin.config.commission'
  | 'admin.config.hourly_guarantee'
  | 'admin.config.weekly_guarantee'
  | 'admin.config.debt_limit'
  | 'admin.config.offer_timeout'
  | 'admin.config.unclaimed_alert'
  | 'admin.config.no_driver_found'
  | 'admin.config.dispatch_phone';

const field = (key: FieldKey) => screen.getByRole('textbox', { name: lv(key) });
const box = (key: MessageKey) => screen.getByRole('checkbox', { name: lv(key) });
const save = () => screen.getByRole('button', { name: lv('admin.action.save') });
const type = (key: FieldKey, value: string) =>
  fireEvent.change(field(key), { target: { value } });
/** jsdom's click does not move focus, so focus the button as a press would. */
const press = (button: HTMLElement) => {
  button.focus();
  fireEvent.click(button);
};
const puts = () => calls().filter(([method]) => method === 'PUT');
const saved = () => screen.findByText(lv('admin.config.saved'));
const refused = () => [...document.querySelectorAll('[aria-invalid="true"]')];

const MAX_EUROS = (PLATFORM_CONFIG_INT_MAX / 100).toFixed(2);

/** Renders the screen on `loaded` and waits for the form. */
async function open(
  routes: Parameters<typeof routeFetch>[0] = [],
  loaded: Record<string, unknown> = row,
) {
  routeFetch([{ path: PATH, body: loaded }, ...routes]);
  render(<ConfigScreen />);
  await screen.findByRole('textbox', { name: lv('admin.config.commission') });
}

/** A gate, and a release that also lets the held answer reach the screen. */
function hold() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const release = () =>
    act(async () => {
      open();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  return { gate, release };
}

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(adminSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('ConfigScreen', () => {
  it('T10 shows cents as euros, and no guarantee as a ticked box (expected)', async () => {
    await open([], { ...row, hourlyGuaranteeCents: null, weeklyGuaranteeCents: 1500 });

    expect(field('admin.config.weekly_guarantee')).toHaveValue('15.00');
    expect(box('admin.config.no_weekly_guarantee')).not.toBeChecked();
    expect(field('admin.config.weekly_guarantee')).toBeEnabled();

    expect(box('admin.config.no_hourly_guarantee')).toBeChecked();
    expect(field('admin.config.hourly_guarantee')).toBeDisabled();
    fireEvent.click(box('admin.config.no_hourly_guarantee'));
    expect(box('admin.config.no_hourly_guarantee')).not.toBeChecked();
    expect(field('admin.config.hourly_guarantee')).toBeEnabled();
  });

  it('T10 keeps a guarantee of 0 cents apart from no guarantee (edge)', async () => {
    const zero = { hourlyGuaranteeCents: 0, weeklyGuaranteeCents: 0 };
    const loaded = { ...row, ...zero };
    await open([{ method: 'PUT', path: PATH, body: loaded }], loaded);

    expect(field('admin.config.hourly_guarantee')).toHaveValue('0.00');
    expect(box('admin.config.no_hourly_guarantee')).not.toBeChecked();
    expect(field('admin.config.weekly_guarantee')).toHaveValue('0.00');
    expect(box('admin.config.no_weekly_guarantee')).not.toBeChecked();
    press(save());

    await saved();
    expect(puts().map(([, , sent]) => sent)).toEqual([{ ...settings, ...zero }]);
  });

  it('T11 saves all nine settings once and shows the stored row (expected)', async () => {
    const body = {
      ...settings,
      commissionPct: 12.5,
      driverDebtLimitCents: 29,
      defaultDispatchMode: 'auto_match',
      noDriverFoundSeconds: 900,
      dispatchPhone: '+37129999000',
    };
    // Not the number sent, so the field can only have it from the answer.
    const stored = { ...row, ...body, dispatchPhone: '+37129999111' };
    await open([{ method: 'PUT', path: PATH, body: stored }]);

    // Refused once first, so the good save has an error to clear.
    type('admin.config.commission', '');
    press(save());
    await screen.findByText(lv('admin.error.invalid_input'));

    type('admin.config.commission', '12,5');
    type('admin.config.debt_limit', '0,29');
    type('admin.config.no_driver_found', '900');
    type('admin.config.dispatch_phone', '29 999 000');
    const mode = screen.getByRole('combobox', { name: lv('admin.config.dispatch_mode') });
    expect(mode).toHaveValue('geozone_queue');
    fireEvent.change(mode, { target: { value: 'auto_match' } });
    press(save());

    expect(await saved()).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(lv('admin.config.saved'));
    expect(puts()).toEqual([['PUT', expect.stringMatching(`${PATH}$`), body]]);
    expect(field('admin.config.dispatch_phone')).toHaveValue(stored.dispatchPhone);
    expect(mode).toHaveValue('auto_match');
    expect(refused()).toEqual([]);
  });

  it.each([
    ['0,5', 50],
    ['50', 5000],
  ])('T11 sends the money text %s as %i cents (edge)', async (text, cents) => {
    const body = { ...settings, driverDebtLimitCents: cents };
    await open([{ method: 'PUT', path: PATH, body: { ...row, ...body } }]);

    type('admin.config.debt_limit', text);
    press(save());

    await saved();
    expect(puts().map(([, , sent]) => sent)).toEqual([body]);
  });

  it('T12 marks every refused field with its own message and sends nothing (failure)', async () => {
    await open();

    type('admin.config.commission', '');
    type('admin.config.debt_limit', '1.234');
    type('admin.config.offer_timeout', '0');
    type('admin.config.no_driver_found', 'abc');
    type('admin.config.dispatch_phone', '67000000');
    press(save());

    const alert = await screen.findByText(lv('admin.error.invalid_input'));
    expect(alert.closest('[role="alert"]')).not.toBeNull();
    expect(refused()).toEqual([
      field('admin.config.commission'),
      field('admin.config.debt_limit'),
      field('admin.config.offer_timeout'),
      field('admin.config.no_driver_found'),
      field('admin.config.dispatch_phone'),
    ]);
    const messages: [FieldKey, string][] = [
      ['admin.config.commission', lv('admin.config.error_commission')],
      ['admin.config.debt_limit', lv('admin.config.error_amount', { max: MAX_EUROS })],
      [
        'admin.config.offer_timeout',
        lv('admin.config.error_seconds', { max: PLATFORM_CONFIG_INT_MAX }),
      ],
      [
        'admin.config.no_driver_found',
        lv('admin.config.error_seconds', { max: PLATFORM_CONFIG_INT_MAX }),
      ],
      ['admin.config.dispatch_phone', lv('admin.config.error_phone')],
    ];
    for (const [key, message] of messages) {
      expect(field(key)).toHaveAccessibleDescription(expect.stringContaining(message));
    }
    await waitFor(() => expect(field('admin.config.commission')).toHaveFocus());
    expect(puts()).toEqual([]);
  });

  it.each([
    ['admin.config.hourly_guarantee', 'admin.config.no_hourly_guarantee'],
    ['admin.config.weekly_guarantee', 'admin.config.no_weekly_guarantee'],
  ] as const)('T12 refuses a blank %s until its box is ticked (failure)', async (key, boxKey) => {
    await open();

    const message = lv('admin.config.error_guarantee', { max: MAX_EUROS, box: lv(boxKey) });
    const phone = field('admin.config.dispatch_phone');

    type(key, '');
    type('admin.config.dispatch_phone', '67000000');
    press(save());

    await screen.findByText(lv('admin.error.invalid_input'));
    expect(refused()).toEqual([field(key), phone]);
    expect(field(key)).toHaveAccessibleDescription(expect.stringContaining(message));
    await waitFor(() => expect(field(key)).toHaveFocus());

    // Ticking clears this field's error with no new save, and only this one's.
    fireEvent.click(box(boxKey));
    expect(box(boxKey)).toBeChecked();
    expect(refused()).toEqual([phone]);
    expect(screen.queryByText(message)).toBeNull();
    expect(phone).toHaveAccessibleDescription(
      expect.stringContaining(lv('admin.config.error_phone')),
    );
    fireEvent.click(box(boxKey));
    expect(box(boxKey)).not.toBeChecked();
    expect(field(key)).toBeEnabled();
    expect(puts()).toEqual([]);
  });

  it.each([
    ['admin.config.no_hourly_guarantee', 'hourlyGuaranteeCents'],
    ['admin.config.no_weekly_guarantee', 'weeklyGuaranteeCents'],
  ] as const)('T12 sends null once %s is ticked (edge)', async (boxKey, name) => {
    const body = { ...settings, [name]: null };
    await open([{ method: 'PUT', path: PATH, body: { ...row, ...body } }]);

    fireEvent.click(box(boxKey));
    press(save());

    await saved();
    expect(puts().map(([, , sent]) => sent)).toEqual([body]);
  });

  it('T13 sends one PUT for two presses and keeps the focus on Save (edge)', async () => {
    const { gate, release } = hold();
    const body = { ...settings, commissionPct: 11 };
    const put = { method: 'PUT', path: PATH, body: { ...row, ...body } };
    await open([{ ...put, gate }, put]);

    type('admin.config.commission', '11');
    const button = save();
    press(button);
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(button).not.toBeDisabled();
    await waitFor(() => expect(button).toHaveFocus());
    press(button);
    expect(button).not.toBeDisabled();

    await release();
    expect(puts()).toHaveLength(1);
    await saved();
    expect(save()).toBe(button);
    expect(button).not.toBeDisabled();
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('T14 empties the saved status on the next edit (edge)', async () => {
    await open([{ method: 'PUT', path: PATH, body: row }]);

    press(save());
    await saved();
    type('admin.config.commission', '14');

    expect(screen.queryByText(lv('admin.config.saved'))).toBeNull();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('T14 keeps text typed while the save is held, and does not say saved (edge)', async () => {
    const { gate, release } = hold();
    const body = { ...row, commissionPct: 11 };
    await open([{ method: 'PUT', path: PATH, body, gate }]);

    type('admin.config.commission', '11');
    press(save());
    await waitFor(() => expect(puts()).toHaveLength(1));
    type('admin.config.commission', '13');
    await release();

    expect(field('admin.config.commission')).toHaveValue('13');
    expect(screen.queryByText(lv('admin.config.saved'))).toBeNull();
  });

  it('T15 keeps the typed values when the save is offline, and a retry works (failure)', async () => {
    const body = { ...settings, commissionPct: 11, driverDebtLimitCents: 7550 };
    await open([
      { method: 'PUT', path: PATH, offline: true },
      { method: 'PUT', path: PATH, body: { ...row, ...body } },
    ]);

    type('admin.config.commission', '11');
    type('admin.config.debt_limit', '75,50');
    press(save());

    expect(await screen.findByRole('alert')).toHaveTextContent(lv('admin.error.offline'));
    expect(field('admin.config.commission')).toHaveValue('11');
    expect(field('admin.config.debt_limit')).toHaveValue('75,50');
    expect(screen.queryByText(lv('admin.config.saved'))).toBeNull();
    expect(puts()).toHaveLength(1);

    press(save());
    await saved();
    expect(puts().map(([, , sent]) => sent)).toEqual([body, body]);
    expect(screen.queryByText(lv('admin.error.offline'))).toBeNull();
  });

  it('T16 offers a retry when the load fails, then shows the form (failure)', async () => {
    routeFetch([
      { path: PATH, status: 500 },
      { path: PATH, body: row },
    ]);
    render(<ConfigScreen />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: lv('admin.action.save') })).toBeNull();
    press(screen.getByRole('button', { name: lv('admin.action.retry') }));

    expect(
      await screen.findByRole('textbox', { name: lv('admin.config.commission') }),
    ).toHaveValue('15');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: lv('admin.action.retry') })).toBeNull();
    await waitFor(() => expect(document.body).not.toHaveFocus());
  });

  it('T17 drops the session and goes to /login when the save answers 403 (failure)', async () => {
    await open([
      { method: 'PUT', path: PATH, status: 403, body: { message: 'insufficient_role' } },
    ]);

    press(save());

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
  });
});
