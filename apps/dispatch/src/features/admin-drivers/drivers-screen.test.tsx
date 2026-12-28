import { formatMessage } from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_LABEL, CATEGORY_LABEL, EMPTY_LIST } from './approval-labels';
import { DriversScreen } from './drivers-screen';
import {
  adminSession,
  detail,
  DRIVER_A,
  routeFetch,
  SESSION_KEY,
  vehicle,
  VEHICLE_B,
} from './test/fixtures';

const { router, search } = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn() },
  search: { value: '' },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search.value),
}));

const lv = (key: Parameters<typeof formatMessage>[1]) => formatMessage('lv', key);

beforeEach(() => {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(adminSession));
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('DriversScreen', () => {
  it('opens one driver when ?id= is set, Back keeping the filter (expected)', async () => {
    search.value = `approval=rejected&id=${DRIVER_A}`;
    routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail() }]);
    render(<DriversScreen />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Jānis Ozols' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: lv('admin.action.back') })).toHaveAttribute(
      'href',
      '/admin/drivers?approval=rejected',
    );
  });

  it.each([
    ['vehicles', '/admin/vehicles', 'expected'],
    ['https://example.com', '/admin/drivers?approval=pending', 'edge'],
  ])('with from=%s, Back goes to %s (%s)', async (from, backHref) => {
    search.value = `id=${DRIVER_A}&from=${from}`;
    routeFetch([{ path: `/admin/drivers/${DRIVER_A}`, body: detail() }]);
    render(<DriversScreen />);

    await screen.findByRole('heading', { level: 1, name: 'Jānis Ozols' });
    expect(screen.getByRole('link', { name: lv('admin.action.back') })).toHaveAttribute(
      'href',
      backHref,
    );
  });

  it('opens at the approval of the car the list named, once: a later refresh leaves the admin alone (expected)', async () => {
    // jsdom has no layout: this spies on the no-op `vitest.setup.ts` puts there.
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const named = { ...vehicle, id: VEHICLE_B, plate: 'CD-5678' };
    search.value = `id=${DRIVER_A}&from=vehicles&vehicle=${VEHICLE_B}`;
    routeFetch([
      { path: `/admin/drivers/${DRIVER_A}`, status: 500 },
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [vehicle, named] }) },
      { method: 'POST', path: `/admin/vehicles/${vehicle.id}/retire`, status: 204 },
      { path: `/admin/drivers/${DRIVER_A}`, body: detail({ vehicles: [named] }) },
    ]);
    render(<DriversScreen />);

    // A load that fails first does not use up the one move.
    fireEvent.click(await screen.findByRole('button', { name: lv('admin.action.retry') }));
    const approval = await screen.findByRole('heading', {
      level: 3,
      name: /^Auto CD-5678 apstiprinājums/,
    });
    // Waited for: the focus moves in an effect, after the content is there.
    await vi.waitFor(() => expect(document.activeElement).toBe(approval));
    expect(scroll.mock.calls).toEqual([[{ block: 'center' }]]);
    expect(scroll.mock.contexts[0]).toBe(approval);

    // Retiring the other car reloads the driver; its own focus rule is the h1.
    const other = within(screen.getByRole('form', { name: 'AB-1234' }));
    fireEvent.click(other.getByRole('button', { name: lv('admin.vehicle.delete') }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: lv('admin.vehicle.delete'),
      }),
    );
    await vi.waitFor(() =>
      expect(screen.queryByRole('form', { name: 'AB-1234' })).toBeNull(),
    );
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })),
    );
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('reads the filter from the URL, and a bad value falls back to pending (edge)', async () => {
    search.value = 'approval=rejected';
    routeFetch([{ path: '/admin/drivers?approval=rejected', body: [] }]);
    const { unmount } = render(<DriversScreen />);
    expect(await screen.findByText(lv(EMPTY_LIST.rejected))).toBeInTheDocument();
    unmount();

    search.value = 'approval=bogus';
    routeFetch([{ path: '/admin/drivers?approval=pending', body: [] }]);
    render(<DriversScreen />);
    expect(await screen.findByText(lv(EMPTY_LIST.pending))).toBeInTheDocument();
  });
});

describe('label maps', () => {
  it('resolve to real catalog text, never the key (edge)', () => {
    for (const key of [
      ...Object.values(APPROVAL_LABEL),
      ...Object.values(CATEGORY_LABEL),
      ...Object.values(EMPTY_LIST),
    ]) {
      expect(lv(key)).not.toBe(key);
    }
  });
});
