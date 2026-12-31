/**
 * The trips slice's public API (#322): a read-only view of past trips. It
 * writes nothing and owns no table; what a trip counts as is `tripStatusFor`
 * in `@taxi/shared`. Four readers share the one query: the driver's own list
 * (`DriverTripScope`), the carrier portal's list and CSV (#323,
 * `CarrierTripScope`), the rider's own list (#17, `RiderTripScope`) and the
 * admin's list and CSV (#20, `/admin/trips`, `AdminTripScope`); the last two
 * are not exported: nothing outside the slice needs them. The one CSV writer
 * is `trips-csv.ts`, with the carrier's columns (`tripsCsv`) and the admin's.
 */
export { tripsCsv } from './trips-csv';
export { TripsModule } from './trips.module';
export { TripsRepository } from './trips.repository';
export type { CarrierTripScope, DriverTripScope } from './trips.repository';
