'use client';

import { DRIVER_APPROVAL_STATUSES } from '@taxi/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { DriverDetail } from './driver-detail';
import { DriverList } from './driver-list';

const filterSchema = z.enum(DRIVER_APPROVAL_STATUSES).catch('pending');

/**
 * `/admin/drivers` — the list, or one driver when `?id=` is set. Both the
 * driver and the list filter live in the URL, so both the page's Back link and
 * the browser's return to the queue the admin came from: this list, or the
 * waiting cars (#391) when `from=vehicles`. That list also names the car, in
 * `vehicle=`, so the page opens at its approval. `useSearchParams` makes the
 * page's server component wrap this in `<Suspense>` (Next 16 fails the build
 * without it).
 */
export function DriversScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get('id');
  const filter = filterSchema.parse(params.get('approval'));

  if (id !== null) {
    const backHref =
      params.get('from') === 'vehicles'
        ? '/admin/vehicles'
        : `/admin/drivers?approval=${filter}`;
    return (
      <DriverDetail
        key={id}
        id={id}
        backHref={backHref}
        vehicleId={params.get('vehicle')}
      />
    );
  }
  return (
    <DriverList
      filter={filter}
      onFilterChange={(next) => router.replace(`/admin/drivers?approval=${next}`)}
    />
  );
}
