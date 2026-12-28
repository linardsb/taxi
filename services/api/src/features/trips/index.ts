/**
 * The trips slice's public API (#322): a read-only view of past trips. It
 * writes nothing and owns no table; what a trip counts as is `tripStatusFor`
 * in `@taxi/shared`. Three readers share the one query: the driver's own list
 * (`DriverTripScope`), the carrier portal's list and CSV (#323,
 * `CarrierTripScope`) and the rider's own list (#17, `RiderTripScope`, not
 * exported: nothing outside the slice needs it).
 */
export { TripsModule } from './trips.module';
export { TripsRepository } from './trips.repository';
export type { CarrierTripScope, DriverTripScope } from './trips.repository';
