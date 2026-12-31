'use client';

import {
  adminDriverSummarySchema,
  adminTripPageSchema,
  formatEur,
  formatMessage,
  type AdminTrip,
} from '@taxi/shared';
import { z } from 'zod';
import { adminFetch } from '@/features/admin-shell';
import {
  BASE_TRIP_COLUMNS,
  TripsScreen,
  type TripColumn,
} from '@/features/carrier';

/**
 * Every driver, for the filter. Module level, so the drivers effect runs once.
 * `/admin/drivers` is a logged staff read: one `staff_access_log` row per
 * screen open, since the drop-down shows names and phones.
 */
const loadAdminDrivers = () =>
  adminFetch('/admin/drivers', z.array(adminDriverSummarySchema));

/** An amount the trip has none of (not `provided`) shows «—». */
const amount = (cents: number | null): string =>
  cents === null ? '—' : formatEur(cents);

const ADMIN_COLUMNS: readonly TripColumn<AdminTrip>[] = [
  ...BASE_TRIP_COLUMNS,
  { label: 'carrier.trips.col_fare', cell: (trip) => amount(trip.fareCents) },
  {
    label: 'admin.trips.col_carrier',
    cell: (trip) =>
      trip.carrierName ?? formatMessage('lv', 'admin.trips.no_carrier'),
  },
  {
    label: 'admin.trips.col_commission',
    cell: (trip) => amount(trip.commissionCents),
  },
];

/**
 * The admin's trips (#20): the ride each driver accepted, every carrier's,
 * and its CSV. The carrier's trips screen with the admin's route, drivers and
 * columns.
 */
export function AdminTrips() {
  return (
    <TripsScreen
      path="/admin/trips"
      pageSchema={adminTripPageSchema}
      loadDrivers={loadAdminDrivers}
      columns={ADMIN_COLUMNS}
      title="admin.nav.trips"
    />
  );
}
