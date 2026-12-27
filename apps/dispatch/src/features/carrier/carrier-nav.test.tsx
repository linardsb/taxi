import { formatMessage } from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CarrierNav } from './carrier-nav';

const { replace, pathname } = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: { value: '/carrier' },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => pathname.value,
}));

const lv = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

const SESSION_KEY = 'taxi.console.session';

const drivers = () =>
  screen.getByRole('link', { name: lv('carrier.nav.drivers') });
const vehicles = () =>
  screen.getByRole('link', { name: lv('carrier.nav.vehicles') });
const trips = () => screen.getByRole('link', { name: lv('carrier.nav.trips') });
const licences = () =>
  screen.getByRole('link', { name: lv('carrier.nav.licences') });

afterEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe('CarrierNav', () => {
  it('T35a: is a named nav linking Drivers, Vehicles, Trips and Licences, only Drivers current on /carrier (expected)', () => {
    pathname.value = '/carrier';
    render(<CarrierNav />);

    expect(
      screen.getByRole('navigation', { name: lv('carrier.nav.label') }),
    ).toBeInTheDocument();
    expect(drivers()).toHaveAttribute('href', '/carrier');
    expect(vehicles()).toHaveAttribute('href', '/carrier/vehicles');
    expect(trips()).toHaveAttribute('href', '/carrier/trips');
    expect(licences()).toHaveAttribute('href', '/carrier/licences');
    expect(drivers()).toHaveAttribute('aria-current', 'page');
    expect(vehicles()).not.toHaveAttribute('aria-current');
    expect(trips()).not.toHaveAttribute('aria-current');
    expect(licences()).not.toHaveAttribute('aria-current');
  });

  it('T35b: marks only Trips current on /carrier/trips, not Drivers whose path it starts with (edge)', () => {
    pathname.value = '/carrier/trips';
    render(<CarrierNav />);

    expect(trips()).toHaveAttribute('aria-current', 'page');
    expect(drivers()).not.toHaveAttribute('aria-current');
    expect(vehicles()).not.toHaveAttribute('aria-current');
  });

  it('T35c: signs out: drops the session and goes to /login (expected)', () => {
    window.localStorage.setItem(SESSION_KEY, '{}');
    render(<CarrierNav />);

    const signOut = screen.getByRole('button', {
      name: lv('admin.nav.logout'),
    });
    expect(signOut).toHaveStyle({ minHeight: '44px' });
    fireEvent.click(signOut);

    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(replace).toHaveBeenCalledWith('/login');
  });

  it('T35d: marks only Vehicles current on /carrier/vehicles (expected)', () => {
    pathname.value = '/carrier/vehicles';
    render(<CarrierNav />);

    expect(vehicles()).toHaveAttribute('aria-current', 'page');
    expect(drivers()).not.toHaveAttribute('aria-current');
    expect(trips()).not.toHaveAttribute('aria-current');
    expect(licences()).not.toHaveAttribute('aria-current');
  });

  it('T55: links Licences last and marks only it current on /carrier/licences (expected)', () => {
    pathname.value = '/carrier/licences';
    render(<CarrierNav />);

    const links = within(
      screen.getByRole('navigation', { name: lv('carrier.nav.label') }),
    ).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/carrier',
      '/carrier/vehicles',
      '/carrier/trips',
      '/carrier/licences',
    ]);
    expect(links[3]).toBe(licences());
    expect(licences()).toHaveAttribute('aria-current', 'page');
    expect(drivers()).not.toHaveAttribute('aria-current');
    expect(vehicles()).not.toHaveAttribute('aria-current');
    expect(trips()).not.toHaveAttribute('aria-current');
  });
});
