import { z } from 'zod';
import { RIDE_CATEGORIES } from '../enums';
import { licenceSchema } from './licence';

export const vehicleSchema = z.object({
  id: z.string().uuid(),
  driverId: z.string().uuid(),
  plate: z.string().min(2).max(10),
  make: z.string().min(1),
  model: z.string().min(1),
  year: z.number().int().min(1990).max(2100),
  category: z.enum(RIDE_CATEGORIES).default('standard'),
  passengerSeats: z.number().int().min(1).max(8),
  hasChildSeat: z.boolean().default(false),
  /**
   * #319 (K3, p. 8.8). The three fields below, none of them the driver's to
   * write, default so a newer app still parses an api from before them.
   */
  wheelchairAccessible: z.boolean().default(false),
  /**
   * The licensed carrier that holds this car, set by an admin or by the
   * carrier that adds the car (#323); null when none holds it.
   */
  carrierId: z.string().uuid().nullable().default(null),
  /**
   * The car's licence card, with its provenance: recorded by an admin, or by
   * the carrier that adds the car. Null until then, and again once the driver
   * changes the plate.
   */
  licenceCard: licenceSchema.nullable().default(null),
});
export type Vehicle = z.infer<typeof vehicleSchema>;

/**
 * A plate as every surface stores it: no whitespace, upper case. The unique
 * index is on `upper(plate)` (`vehicles_plate_uix`), so case is already
 * covered there, but a space is not: `AB 1234` beside `AB1234` would pass it.
 * Every form that writes a plate calls this before sending (#20).
 */
export const normalizePlate = (plate: string): string =>
  plate.replace(/\s+/g, '').toUpperCase();

/**
 * POST body — an ALLOWLIST of what a driver may write, so a field added to
 * `vehicleSchema` is not driver-writable unless it is named here. The server
 * owns `id`, `driverId` comes from the JWT, `category` is admin-set (#20: it
 * picks the pricing tier, so a driver must not self-promote to `limo`), and
 * the carrier link, licence card and wheelchair flag are never the driver's to
 * write (#319). A driver-created vehicle starts at the column defaults. Not `.strict()`: an
 * installed app that still sends `category` has it stripped, not refused.
 */
export const vehicleCreateSchema = vehicleSchema.pick({
  plate: true,
  make: true,
  model: true,
  year: true,
  passengerSeats: true,
  hasChildSeat: true,
});
export type VehicleCreate = z.infer<typeof vehicleCreateSchema>;

/**
 * PATCH body. The refine keeps an empty patch from reaching Drizzle, whose
 * `.set({})` throws. `.partial()` over the defaulted `hasChildSeat` leaves an
 * absent key `undefined` rather than materializing the default — which is
 * exactly what a PATCH must do. `category` is not here at all (admin-only,
 * `adminVehicleUpdateSchema`), so a body of only `category` strips to `{}` and
 * is refused as empty.
 */
export const vehicleUpdateSchema = vehicleCreateSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty update' });
export type VehicleUpdate = z.infer<typeof vehicleUpdateSchema>;
