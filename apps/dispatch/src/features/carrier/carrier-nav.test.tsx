import { formatMessage } from '@taxi/shared';
import { fireEvent, render, screen } from '@testing-library/react';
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
const trips = () => screen.getByRole('link', { name: lv('carrier.nav.trips') });

afterEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe('CarrierNav', () => {
  it('T35: is a named nav linking Drivers and Trips, Drivers current on /carrier (expected)', () => {
    pathname.value = '/carrier';
    render(<CarrierNav />);

    expect(
      screen.getByRole('navigation', { name: lv('carrier.nav.label') }),
    ).toBeInTheDocument();
    expect(drivers()).toHaveAttribute('href', '/carrier');
    expect(trips()).toHaveAttribute('href', '/carrier/trips');
    expect(drivers()).toHaveAttribute('aria-current', 'page');
    expect(trips()).not.toHaveAttribute('aria-current');
  });

  it('T35: marks only Trips current on /carrier/trips, not Drivers whose path it starts with (edge)', () => {
    pathname.value = '/carrier/trips';
    render(<CarrierNav />);

    expect(trips()).toHaveAttribute('aria-current', 'page');
    expect(drivers()).not.toHaveAttribute('aria-current');
  });

  it('T35: signs out: drops the session and goes to /login (expected)', () => {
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
});
