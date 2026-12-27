import {
  APPROVAL_REASON_LABEL_KEYS,
  formatMessage,
  type AuthSession,
  type CarrierDriver,
  type CarrierVehicle,
} from '@taxi/shared';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CarrierVehicles } from './carrier-vehicles';

// ONE router object, as Next's is: the load effect depends on it, so a mock
// minting a new router per render would refetch on every render.
const { router, replace } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, push: vi.fn() } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

type Key = Parameters<typeof formatMessage>[1];
const lv = (key: Key) => formatMessage('lv', key);

const SESSION_KEY = 'taxi.console.session';
const DANGER_BORDER = '1px solid var(--color-danger)';
const PLAIN_BORDER = '1px solid var(--color-border)';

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

const driver = (n: number, displayName: string): CarrierDriver => ({
  userId: `d0000000-0000-4000-8000-00000000000${n}`,
  displayName,
  phone: `+3712000000${n}`,
  approvalStatus: 'approved',
  registerNumber: `TR-00000${n}`,
  notice: null,
});
const anna = driver(1, 'Anna Liepa');
/** The one the tests pick: not the first, so a form sending the first fails. */
const peteris = driver(2, 'Pēteris Ozols');

const car = (
  n: number,
  overrides: Partial<CarrierVehicle> = {},
): CarrierVehicle => ({
  vehicleId: `e0000000-0000-4000-8000-00000000000${n}`,
  plate: `AA-100${n}`,
  make: 'Škoda',
  model: 'Octavia',
  year: 2019,
  driverName: 'Anna Liepa',
  status: 'pending',
  reason: null,
  ...overrides,
});

/** What the form is filled with, by the label of each field. */
const typed = {
  'admin.vehicle.plate': 'ab 1234',
  'admin.vehicle.make': 'Toyota',
  'admin.vehicle.model': 'Corolla',
  'admin.vehicle.year': '2021',
  // Not the 4 the form starts with, so the typed one is what is sent.
  'admin.vehicle.seats': '6',
  'admin.vehicle.card_number': 'LK-0001',
  'admin.vehicle.card_expires': '2028-06-30',
  'admin.vehicle.card_document': 'scan-0001.pdf',
} as const satisfies Partial<Record<Key, string>>;
type TypedKey = keyof typeof typed;
const TYPED_KEYS = Object.keys(typed) as TypedKey[];

/** The POST body for `typed`, `peteris` and the child seat. */
const expectedBody = {
  driverId: peteris.userId,
  plate: 'AB1234',
  make: 'Toyota',
  model: 'Corolla',
  year: 2021,
  passengerSeats: 6,
  hasChildSeat: true,
  licenceCard: {
    number: 'LK-0001',
    expiresOn: '2028-06-30',
    documentRef: 'scan-0001.pdf',
  },
};

const added = car(9, {
  plate: 'AB1234',
  make: 'Toyota',
  model: 'Corolla',
  year: 2021,
  driverName: peteris.displayName,
});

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

type Reply = () => Promise<Response>;
const reply =
  (status: number, body?: unknown): Reply =>
  async () =>
    answer(status, body);
/** No network: `fetch` rejects as a browser's does offline. */
const offline: Reply = () => Promise.reject(new TypeError('Failed to fetch'));

/** A reply that waits until the test settles it with another one. */
function held() {
  let settle!: (r: Reply) => void;
  const response = new Promise<Reply>((resolve) => {
    settle = resolve;
  }).then((r) => r());
  return { reply: () => response, settle };
}

const callsOf = (
  method: 'GET' | 'POST',
  path: '/carrier/vehicles' | '/carrier/drivers' = '/carrier/vehicles',
) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith(path) && (init?.method ?? 'GET') === method,
    );

/**
 * Answers each request from its own list, in turn. A request beyond the list
 * is refused, which the screen would show as offline: the tests that expect
 * the offline text count their requests.
 */
function serve({
  lists = [reply(200, [])],
  drivers = [reply(200, [anna, peteris])],
  posts = [],
}: {
  lists?: Reply[];
  drivers?: Reply[];
  posts?: Reply[];
} = {}) {
  const left = {
    'GET /carrier/vehicles': [...lists],
    'GET /carrier/drivers': [...drivers],
    'POST /carrier/vehicles': [...posts],
  };
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    const route = `${init?.method ?? 'GET'} ${path}`;
    const next = left[route as keyof typeof left]?.shift();
    if (next === undefined) throw new Error(`unexpected fetch ${route}`);
    return next();
  });
}

const field = (key: Key) =>
  screen.getByLabelText(lv(key)) as HTMLInputElement | HTMLSelectElement;
const driverSelect = () => field('carrier.trips.driver');
const childSeat = () => field('admin.vehicle.child_seat');
const form = () =>
  screen.getByRole('form', { name: lv('carrier.vehicles.add') });
const button = (key: Key) => screen.getByRole('button', { name: lv(key) });
const addButton = () => button('carrier.vehicles.add');
const saveButton = () => button('carrier.drivers.save');
const heading = () =>
  screen.getByRole('heading', { name: lv('carrier.vehicles.title') });

const type = (key: TypedKey, value: string) =>
  fireEvent.change(field(key), { target: { value } });

/** Renders the screen with no cars and opens the form. */
async function openForm() {
  render(<CarrierVehicles />);
  await screen.findByText(lv('carrier.vehicles.empty'));
  fireEvent.click(addButton());
}

/** A select ignores a value it has no option for, so the drivers come first. */
const driversLoaded = () =>
  within(driverSelect()).findByRole('option', { name: /Pēteris Ozols/ });

async function fillAll() {
  await driversLoaded();
  fireEvent.change(driverSelect(), { target: { value: peteris.userId } });
  for (const key of TYPED_KEYS) type(key, typed[key]);
  fireEvent.click(childSeat());
}

const expectAllKept = () => {
  expect(driverSelect()).toHaveValue(peteris.userId);
  for (const key of TYPED_KEYS) expect(field(key)).toHaveValue(typed[key]);
  expect(childSeat()).toBeChecked();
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

describe('CarrierVehicles', () => {
  it('T91: shows the loading status and no table while GET /carrier/vehicles is pending (edge)', async () => {
    serve({ lists: [held().reply] });

    render(<CarrierVehicles />);

    expect(screen.getByText(lv('console.loading'))).toHaveAttribute(
      'role',
      'status',
    );
    await vi.waitFor(() => expect(callsOf('GET')).toHaveLength(1));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('T92: says the carrier has no cars yet and offers [Add vehicle], with no table (edge)', async () => {
    serve();

    render(<CarrierVehicles />);

    expect(
      await screen.findByText(lv('carrier.vehicles.empty')),
    ).toBeInTheDocument();
    expect(addButton()).toHaveStyle({ minHeight: '44px' });
    expect(screen.queryByText(lv('console.loading'))).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it("T93: lists each car with its status, and the admin's reason for a rejected one (expected)", async () => {
    const waiting = car(1, { status: 'pending' });
    const approved = car(2, {
      status: 'approved',
      make: 'Toyota',
      model: 'Corolla',
      year: 2022,
      driverName: 'Pēteris Ozols',
    });
    const checked = car(3, { status: 'checked', driverName: null });
    const rejected = car(4, {
      status: 'rejected',
      reason: { code: 'reject_other', text: 'Kartīte nav salasāma' },
    });
    const noCard = car(5, { status: 'no_card' });
    serve({
      lists: [reply(200, [waiting, approved, checked, rejected, noCard])],
    });

    render(<CarrierVehicles />);

    // The table takes its name from the heading; no caption repeats it.
    const table = await screen.findByRole('table', {
      name: lv('carrier.vehicles.title'),
    });
    expect(table).toHaveAttribute('aria-labelledby', heading().id);
    expect(table.querySelector('caption')).toBeNull();

    /** The cells after the plate: car, driver, status, reason. */
    const cellsOf = ({ plate }: CarrierVehicle) =>
      within(
        within(table).getByRole('rowheader', { name: plate }).closest('tr')!,
      )
        .getAllByRole('cell')
        .map((cell) => cell.textContent);

    expect(cellsOf(waiting).slice(1)).toEqual([
      'Anna Liepa',
      lv('admin.approval.pending'),
      '—',
    ]);
    expect(cellsOf(approved).slice(1)).toEqual([
      'Pēteris Ozols',
      lv('admin.approval.approved'),
      '—',
    ]);
    expect(cellsOf(checked).slice(1)).toEqual([
      '—',
      lv('carrier.vehicles.status_checked'),
      '—',
    ]);
    expect(cellsOf(rejected).slice(1)).toEqual([
      'Anna Liepa',
      lv('admin.approval.rejected'),
      `${lv(APPROVAL_REASON_LABEL_KEYS.reject_other)}: Kartīte nav salasāma`,
    ]);
    expect(cellsOf(noCard).slice(1)).toEqual([
      'Anna Liepa',
      lv('carrier.licences.state_none'),
      '—',
    ]);

    for (const v of [waiting, approved])
      for (const part of [v.make, v.model, String(v.year)])
        expect(cellsOf(v)[0]).toContain(part);
  });

  it('T94: keeps the focus on one busy retry through a 500 and offline, then moves it to the heading (failure)', async () => {
    const second = held();
    const third = held();
    serve({ lists: [reply(500), second.reply, third.reply] });

    render(<CarrierVehicles />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('carrier.vehicles.load_failed'),
    );
    const retry = button('admin.action.retry');
    expect(retry).toHaveStyle({ minHeight: '44px' });
    // A browser drops the focus from a disabled button; jsdom does not, so
    // being enabled is what keeps the focus there.
    const expectBusyInPlace = () => {
      expect(button('admin.action.retry')).toBe(retry);
      expect(retry).toHaveFocus();
      expect(retry).toBeEnabled();
      expect(retry).toHaveAttribute('aria-busy', 'true');
    };
    retry.focus();
    fireEvent.click(retry);

    await vi.waitFor(() => expect(callsOf('GET')).toHaveLength(2));
    expectBusyInPlace();
    // A second press while the reload runs asks for nothing.
    fireEvent.click(retry);
    second.settle(offline);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(callsOf('GET')).toHaveLength(2);
    expect(button('admin.action.retry')).toBe(retry);
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute('aria-busy', 'false');
    fireEvent.click(retry);

    await vi.waitFor(() => expect(callsOf('GET')).toHaveLength(3));
    expectBusyInPlace();
    third.settle(reply(200, [car(1)]));

    expect(
      await screen.findByRole('rowheader', { name: car(1).plate }),
    ).toBeInTheDocument();
    // The focus moves in an effect, which may run after the row is found.
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.queryByRole('button', { name: lv('admin.action.retry') }),
    ).toBeNull();
    expect(callsOf('GET')).toHaveLength(3);
  });

  it('T95a: adds a car with one POST of exactly what was typed and picked, the plate normalised (expected)', async () => {
    serve({
      lists: [reply(200, []), reply(200, [added])],
      posts: [reply(201, added)],
    });

    await openForm();
    await fillAll();
    // jsdom has no implicit submission on Enter; clicking the form's submit
    // button is the same submit event Enter fires in a browser.
    fireEvent.click(saveButton());

    await screen.findByRole('rowheader', { name: added.plate });
    expect(callsOf('POST')).toHaveLength(1);
    expect(JSON.parse(String(callsOf('POST')[0]![1]!.body))).toEqual(
      expectedBody,
    );
  });

  it('T95b: opens on the driver select with 44 px targets; after the save refetches the list, says saved and focuses the heading (expected)', async () => {
    const refetch = held();
    serve({
      lists: [reply(200, []), refetch.reply],
      posts: [reply(201, added)],
    });

    await openForm();

    expect(driverSelect()).toHaveFocus();
    for (const target of [
      driverSelect(),
      ...TYPED_KEYS.map(field),
      // A checkbox's target is its whole label row.
      childSeat().closest('label')!,
      saveButton(),
      button('carrier.drivers.cancel'),
    ])
      expect(target).toHaveStyle({ minHeight: '44px' });
    expect(form()).toBeInTheDocument();
    expect(screen.queryByText(lv('carrier.vehicles.saved'))).toBeNull();
    expect(callsOf('GET')).toHaveLength(1);

    await fillAll();
    fireEvent.click(saveButton());

    // While the list still loads: the save itself moves the focus, so it is
    // not left on the page's top until, or unless, the list arrives.
    await vi.waitFor(() => expect(callsOf('GET')).toHaveLength(2));
    await vi.waitFor(() => expect(heading()).toHaveFocus());
    expect(screen.getByText(lv('carrier.vehicles.saved'))).toHaveAttribute(
      'role',
      'status',
    );
    expect(screen.queryByRole('form')).toBeNull();

    refetch.settle(reply(200, [added]));
    expect(
      await screen.findByRole('rowheader', { name: added.plate }),
    ).toBeInTheDocument();
    expect(heading()).toHaveFocus();
    expect(screen.getByText(lv('carrier.vehicles.saved'))).toBeInTheDocument();
    expect(callsOf('GET')).toHaveLength(2);
  });

  it('T96a: ties the drivers loading and its 500 to the select, and a successful retry focuses the select, a typed plate kept (failure)', async () => {
    const first = held();
    const second = held();
    serve({ drivers: [first.reply, second.reply] });

    await openForm();
    type('admin.vehicle.plate', 'ab 1234');
    const expectState = (key: Key) =>
      expect(driverSelect()).toHaveAccessibleDescription(
        expect.stringContaining(lv(key)),
      );
    const expectPlateKept = () =>
      expect(field('admin.vehicle.plate')).toHaveValue('ab 1234');

    expectState('console.loading');
    first.settle(reply(500));

    expect(await within(form()).findByRole('alert')).toHaveTextContent(
      lv('carrier.drivers.load_failed'),
    );
    expectState('carrier.drivers.load_failed');
    expectPlateKept();

    const retry = button('admin.action.retry');
    expect(retry).toHaveStyle({ minHeight: '44px' });
    retry.focus();
    fireEvent.click(retry);

    await vi.waitFor(() =>
      expect(callsOf('GET', '/carrier/drivers')).toHaveLength(2),
    );
    expectState('console.loading');
    expect(retry).toHaveFocus();
    expectPlateKept();
    second.settle(reply(200, [anna, peteris]));

    await driversLoaded();
    await vi.waitFor(() => expect(driverSelect()).toHaveFocus());
    expect(driverSelect()).toHaveAccessibleDescription('');
    expectPlateKept();
    expect(callsOf('GET', '/carrier/drivers')).toHaveLength(2);
  });

  it('T96b: ties offline and «no drivers yet», with its link to them, to the select, a typed plate kept (edge)', async () => {
    serve({ drivers: [offline, reply(200, [])] });

    await openForm();
    type('admin.vehicle.plate', 'ab 1234');

    expect(await within(form()).findByRole('alert')).toHaveTextContent(
      lv('admin.error.offline'),
    );
    expect(driverSelect()).toHaveAccessibleDescription(
      expect.stringContaining(lv('admin.error.offline')),
    );
    expect(callsOf('GET', '/carrier/drivers')).toHaveLength(1);
    expect(field('admin.vehicle.plate')).toHaveValue('ab 1234');

    fireEvent.click(button('admin.action.retry'));

    const link = await within(form()).findByRole('link');
    expect(link).toHaveAttribute('href', '/carrier');
    expect(link).toHaveStyle({ minHeight: '44px' });
    expect(driverSelect()).toHaveAccessibleDescription(
      expect.stringContaining(lv('carrier.vehicles.no_drivers')),
    );
    expect(within(form()).queryByRole('alert')).toBeNull();
    expect(callsOf('GET', '/carrier/drivers')).toHaveLength(2);
    expect(field('admin.vehicle.plate')).toHaveValue('ab 1234');
  });

  it('T97: keeps everything typed and picked, and the session, on plate_taken, driver_not_found and offline (failure)', async () => {
    serve({
      posts: [
        reply(409, { message: 'plate_taken', statusCode: 409 }),
        reply(404, { message: 'driver_not_found', statusCode: 404 }),
        offline,
      ],
    });

    await openForm();
    await fillAll();

    const refusals: Key[] = [
      'admin.error.plate_taken',
      'admin.error.driver_not_found',
      'admin.error.offline',
    ];
    for (const [i, message] of refusals.entries()) {
      fireEvent.click(saveButton());

      await vi.waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(lv(message)),
      );
      expect(callsOf('POST')).toHaveLength(i + 1);
      expectAllKept();
    }

    expect(callsOf('GET')).toHaveLength(1);
    expect(screen.queryByText(lv('carrier.vehicles.saved'))).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(SESSION_KEY)).not.toBeNull();
  });

  it('T98: refuses no driver and an empty card document, then 9 seats and a card expiry in 1999, marking only what is wrong and stating both limits, without a request; Cancel returns focus to [Add vehicle] (failure)', async () => {
    serve();

    await openForm();
    // Loaded, so that not picking one is all that is wrong with the driver.
    await driversLoaded();
    for (const key of TYPED_KEYS)
      if (key !== 'admin.vehicle.card_document') type(key, typed[key]);

    // Settled before the checks, so a wrongly sent POST would be seen.
    await act(async () => {
      fireEvent.click(saveButton());
    });

    expect(screen.getByRole('alert')).toHaveTextContent(
      lv('carrier.vehicles.invalid'),
    );
    const refused = [driverSelect(), field('admin.vehicle.card_document')];
    expect(
      Array.from(form().querySelectorAll('[aria-invalid="true"]')),
    ).toEqual(refused);
    // Sighted carriers see which field failed: the border, not only aria.
    for (const control of [driverSelect(), ...TYPED_KEYS.map(field)])
      expect(control.style.border).toBe(
        refused.includes(control) ? DANGER_BORDER : PLAIN_BORDER,
      );
    expect(callsOf('POST')).toHaveLength(0);

    // All right but these two: the message has to state their limits.
    await fillAll();
    type('admin.vehicle.seats', '9');
    type('admin.vehicle.card_expires', '1999-12-31');
    await act(async () => {
      fireEvent.click(saveButton());
    });

    expect(
      Array.from(form().querySelectorAll('[aria-invalid="true"]')),
    ).toEqual([
      field('admin.vehicle.seats'),
      field('admin.vehicle.card_expires'),
    ]);
    expect(screen.getByRole('alert')).toHaveTextContent('no 1 līdz 8');
    expect(screen.getByRole('alert')).toHaveTextContent('2000. gada');
    expect(callsOf('POST')).toHaveLength(0);

    fireEvent.click(button('carrier.drivers.cancel'));

    await vi.waitFor(() => expect(addButton()).toHaveFocus());
    expect(screen.queryByRole('form')).toBeNull();
    expect(callsOf('POST')).toHaveLength(0);
  });

  it('T99: keeps the submit busy, enabled and focused and Cancel disabled while the POST runs, and a second press sends nothing (edge)', async () => {
    const post = held();
    serve({
      lists: [reply(200, []), reply(200, [added])],
      posts: [post.reply, reply(201, added)],
    });

    await openForm();
    await fillAll();
    const save = saveButton();
    save.focus();
    fireEvent.click(save);

    await vi.waitFor(() => expect(callsOf('POST')).toHaveLength(1));
    const expectBusy = () => {
      expect(button('carrier.drivers.saving')).toBe(save);
      expect(save).toHaveAttribute('aria-busy', 'true');
      // A browser drops the focus from a disabled button; jsdom does not, so
      // being enabled is what keeps the focus there.
      expect(save).toBeEnabled();
      expect(save).toHaveFocus();
      // The car is being added: closing the form would hide a refusal.
      expect(button('carrier.drivers.cancel')).toBeDisabled();
    };
    expectBusy();

    // Settled before the check, so a wrongly sent second POST would be seen.
    await act(async () => {
      fireEvent.click(save);
    });
    expect(callsOf('POST')).toHaveLength(1);
    expectBusy();

    post.settle(reply(201, added));
    await screen.findByRole('rowheader', { name: added.plate });
    expect(callsOf('POST')).toHaveLength(1);
  });

  it('T100: drops the session and goes to /login on a 403 (failure)', async () => {
    serve({ lists: [reply(403)] });

    render(<CarrierVehicles />);

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(callsOf('GET')).toHaveLength(1);
  });
});
