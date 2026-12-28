import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { carriers } from './carriers';
import { licenceVerificationEnum, rideCategoryEnum } from './enums';
import { drivers } from './drivers';

/** Mirrors `vehicleSchema` (@taxi/shared). `has_child_seat` is the vehicle attribute; `is_female` lives on the driver. */
export const vehicles = pgTable(
  'vehicles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    driverId: uuid('driver_id')
      .notNull()
      .references(() => drivers.userId),
    plate: text('plate').notNull(),
    make: text('make').notNull(),
    model: text('model').notNull(),
    year: integer('year').notNull(),
    category: rideCategoryEnum('category').notNull().default('standard'),
    passengerSeats: integer('passenger_seats').notNull(),
    hasChildSeat: boolean('has_child_seat').notNull().default(false),
    /**
     * Set when the car leaves service (#316). Vehicles are never deleted —
     * 35.² (5) protects them as records — so "the driver's cars" means
     * `retired_at IS NULL` everywhere except reads of a past ride's car.
     */
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    /**
     * When the car was added (#391). NULL means before migration 0038, which
     * stored no date for the cars already there.
     */
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    /**
     * #319 (K3). The carrier link, the licence card and the wheelchair flag
     * are updated only by the admin (`PATCH /admin/vehicles/:id`); the carrier
     * portal sets the link and the card on INSERT (`carrier_attestation`,
     * #323). The driver's own routes cannot set them, but a driver changing
     * the plate clears the card. Every UPDATE copies the previous row into
     * `vehicle_versions` (migration 0021).
     */
    carrierId: uuid('carrier_id').references(() => carriers.id),
    /** The expiry is the last valid day, Europe/Riga (`licenceExpirySchema`). */
    licenceCardNumber: text('licence_card_number'),
    licenceCardExpiresOn: date('licence_card_expires_on', { mode: 'string' }),
    licenceCardVerifiedBy: licenceVerificationEnum('licence_card_verified_by'),
    licenceCardDocumentRef: text('licence_card_document_ref'),
    wheelchairAccessible: boolean('wheelchair_accessible')
      .notNull()
      .default(false),
  },
  (t) => [
    /**
     * The plate is the identity a rider matches at the kerb, so two drivers
     * must not be able to register one. Indexed on `upper(plate)`, not the raw
     * column: a plain unique index is bypassed by a single lowercase letter,
     * which would leave the constraint present and the guarantee absent.
     * Partial on ACTIVE cars (#316, D3): a retired car's plate can be
     * registered again.
     */
    uniqueIndex('vehicles_plate_uix')
      .on(sql`upper(${t.plate})`)
      .where(sql`${t.retiredAt} IS NULL`),
    /** A licence card is all four columns or none, so provenance always sits beside its values. */
    check(
      'vehicles_licence_card_ck',
      sql`num_nulls(${t.licenceCardNumber}, ${t.licenceCardExpiresOn}, ${t.licenceCardVerifiedBy}, ${t.licenceCardDocumentRef}) IN (0, 4)`,
    ),
  ],
);
