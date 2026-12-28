import type { TrackingView } from '@taxi/shared';
import { render, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TrackingLive } from './tracking-map';

// The REAL leaflet, unlike the other two files here: what it does with the
// options is what these tests are about.

const view: TrackingView = {
  state: 'arriving',
  card: {
    trip: null,
    rates: {
      baseCents: 200,
      perKmCents: 80,
      perMinuteCents: 15,
      minimumFareCents: 350,
    },
    complaintsEmail: 'sudzibas@example.invalid',
    assigned: null,
  },
  position: { lat: 56.95, lng: 24.1, at: '2026-08-11T09:00:00.000Z' },
  etaMinutes: 4,
  dispatchPhone: '+37160000000',
  updatedAt: '2026-08-11T09:00:00.000Z',
};

const renderMap = async () => {
  const { container } = render(
    <TrackingLive token="Ab3_-6qhTGplK0vw" lang="lv" initial={view} />,
  );
  const map = container.querySelector<HTMLElement>('[aria-hidden="true"]')!;
  const pin = await waitFor(() => {
    const found = map.querySelector('.leaflet-marker-icon');
    expect(found).not.toBeNull();
    return found!;
  });
  return { map, pin };
};

it("gives the car's pin its image instead of leaving leaflet to guess (expected — #326)", async () => {
  const { pin } = await renderMap();

  // Leaflet's own guess is the bare `marker-icon.png`, which no build serves.
  // The import path is what the build swaps for the hashed address.
  expect(pin.getAttribute('src')).toMatch(
    /\/leaflet\/dist\/images\/marker-icon\.png$/,
  );
});

it('keeps Tab out of the hidden map and its pin (edge — #326)', async () => {
  const { map, pin } = await renderMap();

  expect(map.tabIndex).toBe(-1);
  expect((pin as HTMLElement).tabIndex).toBe(-1);
});
