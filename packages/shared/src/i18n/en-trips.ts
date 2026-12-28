import type { lvTrips } from './lv-trips';

/** English trip history strings (#322, #17) — see `lv-trips.ts`. */
export const enTrips = {
  'trip_status.provided': 'Provided',
  'trip_status.refused': 'Refused',
  'trip_status.released': 'Released',
  'trip_status.cancelled': 'Cancelled',
  'trip_status.offered': 'Offered only',
  'driver.trips.title': 'Trips (3 months)',
  'driver.trips.detail_title': 'Trip',
  'driver.trips.fare_note':
    'Amounts are the full ride fare, before commission.',
  'driver.trips.fare': 'Ride fare: {amount}',
  'driver.trips.quoted': 'Quoted fare: {amount}',
  'driver.trips.reason': 'Reason: {reason}',
  'driver.trips.area_unknown': 'Area not recorded',
  'driver.trips.empty': 'No trips in the last 3 months',
  'driver.trips.loading': 'Loading…',
  'driver.trips.more': 'Show more',
  'driver.trips.offline': 'No connection. Showing the last loaded data.',
  'driver.error.trip_not_found': 'Trip not found',
  'rider.trips.title': 'Ride history',
  'rider.trips.count': 'Rides in the list: {count}',
  'rider.trips.empty': 'No rides yet',
  'rider.trips.from': 'From: {address}',
  'rider.trips.to': 'To: {address}',
  'rider.trips.fare': 'Fare: {amount}',
  'rider.trips.cancelled_by_driver': 'The driver cancelled',
  'rider.trips.more': 'Show more',
} as const satisfies Record<keyof typeof lvTrips, string>;
