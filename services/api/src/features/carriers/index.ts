/**
 * The carriers slice's public API (#319). `adminLicence` is the one owner of
 * an admin entry's licence provenance; the drivers slice's admin vehicle
 * write uses it for a car's licence card. `provisionCarrierLogin` is the one
 * writer of a carrier's login (#323), for `scripts/provision-staff.ts`. The
 * carrier portal also adds a carrier's drivers, stamped by `carrierLicence`.
 */
export { CarriersModule } from './carriers.module';
export { adminLicence } from './carriers.repository';
export { provisionCarrierLogin } from './portal/carrier-portal.repository';
