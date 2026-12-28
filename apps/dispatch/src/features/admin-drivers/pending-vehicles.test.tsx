import { formatMessage, type MessageKey } from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingVehicles } from './pending-vehicles';
import {
  adminSession,
  calls,
  DRIVER_A,
  DRIVER_B,
  routeFetch,
  SESSION_KEY,
  VEHICLE_A,
  VEHICLE_B,
} from './test/fixtures';

// ONE router object, as Next's is: the load effect depends on it.
const { router, replace } = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace, push: vi.fn() } };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const lv = (key: MessageKey) => formatMessage('lv', key);

const PATH = '/admin/vehicles/pending';

const fullRow = {
  vehicleId: VEHICLE_A,
  plate: 'AB-1234',
  make: 'Škoda',
  model: 'Octavia',
  year: 2019,
  carrierName: 'SIA Testa Taksi',
  driverId: DRIVER_A,
  driverName: 'Jānis Ozols',
  createdAt: '2026-12-01T23:30:00.000Z',
};
const bareRow = {
  ...fullRow,
  vehicleId: VEHICLE_B,
  plate: 'CD-5678',
  driverId: DRIVER_B,
  carrierName: null,
  driverName: null,
  createdAt: null,
};

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(adminSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const rowOf = (plate: string) =>
  screen.getByRole('rowheader', { name: plate }).closest('tr') as HTMLTableRowElement;

/** The exact text of a row's cell under the column with this header. */
const cellText = (plate: string, column: MessageKey) => {
  const index = screen
    .getAllByRole('columnheader')
    .findIndex((header) => header.textContent === lv(column));
  expect(index, `no column ${column}`).toBeGreaterThanOrEqual(0);
  return rowOf(plate).cells[index]?.textContent;
};

const heading = () =>
  screen.getByRole('heading', { level: 1, name: lv('admin.vehicles.title') });

describe('PendingVehicles', () => {
  it('shows loading, then a row per car with its link to the driver (expected)', async () => {
    routeFetch([{ path: PATH, body: [fullRow, bareRow] }]);
    render(<PendingVehicles />);

    expect(screen.getByText(lv('console.loading'))).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: heading().textContent ?? '' });
    expect(screen.queryByText(lv('console.loading'))).toBeNull();
    expect(within(table).getAllByRole('row')).toHaveLength(3); // header + 2

    expect(cellText('AB-1234', 'admin.vehicle.plate')).toBe('AB-1234');
    expect(cellText('AB-1234', 'carrier.vehicles.col_car')).toBe('Škoda Octavia, 2019');
    expect(cellText('AB-1234', 'admin.vehicle.carrier')).toBe('SIA Testa Taksi');
    expect(cellText('AB-1234', 'carrier.trips.driver')).toBe('Jānis Ozols');
    // 23:30 UTC on the 1st is 01:30 on the 2nd in Rīga.
    expect(cellText('AB-1234', 'admin.vehicles.col_added')).toBe('2.12.2026.');

    const link = within(rowOf('AB-1234')).getByRole('link', { name: lv('admin.action.open') });
    expect(link).toHaveAttribute(
      'href',
      `/admin/drivers?id=${DRIVER_A}&from=vehicles&vehicle=${VEHICLE_A}`,
    );
    expect(link).toHaveAccessibleDescription('AB-1234');

    expect(cellText('CD-5678', 'admin.vehicle.carrier')).toBe(lv('admin.vehicle.no_carrier'));
    expect(cellText('CD-5678', 'carrier.trips.driver')).toBe(lv('admin.drivers.no_name'));
    expect(cellText('CD-5678', 'admin.vehicles.col_added')).toBe(
      lv('admin.vehicles.added_unknown'),
    );
  });

  it('shows the empty state when no car is waiting (edge)', async () => {
    routeFetch([{ path: PATH, body: [] }]);
    render(<PendingVehicles />);

    expect(await screen.findByText(lv('admin.vehicles.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows an error whose retry parks focus on the heading and reloads (failure)', async () => {
    routeFetch([
      { path: PATH, status: 500 },
      { path: PATH, body: [fullRow] },
    ]);
    render(<PendingVehicles />);

    expect(await screen.findByRole('alert')).toHaveTextContent(lv('admin.error.generic'));
    // jsdom's click does not move focus, so focus the button as a press would.
    const retry = screen.getByRole('button', { name: lv('admin.action.retry') });
    retry.focus();
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);

    expect(document.activeElement).toBe(heading());
    expect(await screen.findByRole('rowheader', { name: 'AB-1234' })).toBeInTheDocument();
    expect(document.activeElement).toBe(heading());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says there is no network when the request never lands (failure)', async () => {
    routeFetch([{ path: PATH, offline: true }]);
    render(<PendingVehicles />);

    expect(await screen.findByRole('alert')).toHaveTextContent(lv('admin.error.offline'));
    // An unrouted fetch reads as offline too, so pin the request itself.
    expect(calls()).toEqual([['GET', expect.stringMatching(`${PATH}$`), undefined]]);
  });

  it('drops a non-admin session and bounces to /login (failure)', async () => {
    routeFetch([{ path: PATH, status: 403, body: { message: 'insufficient_role' } }]);
    render(<PendingVehicles />);

    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
