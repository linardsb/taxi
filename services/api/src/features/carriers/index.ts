/**
 * The carriers slice's public API (#319). `adminLicence` is the one owner of
 * an admin entry's licence provenance; the drivers slice's admin vehicle
 * write uses it for a car's licence card.
 */
export { CarriersModule } from './carriers.module';
export { adminLicence } from './carriers.repository';
