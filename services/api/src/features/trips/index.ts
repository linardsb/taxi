/**
 * The trips slice's public API (#322): a read-only view of past trips. It
 * writes nothing and owns no table; what a trip counts as is `tripStatusFor`
 * in `@taxi/shared`. The carrier's list (#323) adds its scope to `TripScope`
 * here and reuses the query.
 */
export { TripsModule } from './trips.module';
export { TripsRepository } from './trips.repository';
export type { TripScope } from './trips.repository';
