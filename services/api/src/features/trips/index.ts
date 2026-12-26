/**
 * The trips slice's public API (#322): a read-only view of past trips. It
 * writes nothing and owns no table; what a trip counts as is `tripStatusFor`
 * in `@taxi/shared`. Two readers share the one query: the driver's own list
 * (`DriverTripScope`) and the carrier portal's list and CSV (#323,
 * `CarrierTripScope`).
 */
export { TripsModule } from './trips.module';
export { TripsRepository } from './trips.repository';
export type { CarrierTripScope, DriverTripScope } from './trips.repository';
