import type { LatLng, RideCategory, RigaPilotDistrict } from '@taxi/shared';
import { RIDE_CATEGORIES, RIGA_PILOT_DISTRICTS } from '@taxi/shared';
import type { Db } from '../client';
import { polygonToEwkt } from '../postgis';
import {
  carriers,
  cities,
  geozones,
  platformConfig,
  rideTariffs,
} from '../schema';

/** Fixed UUIDs — deterministic, so the seed is re-runnable and referenceable in tests. */
export const RIGA_CITY_ID = '00000000-0000-4000-8000-000000000001';
export const RIGA_CONFIG_ID = '00000000-0000-4000-8000-000000000002';
/** The seed's placeholder carrier (#319). */
export const RIGA_CARRIER_ID = '00000000-0000-4000-8000-000000000301';

export const RIGA_TARIFF_IDS: Record<RideCategory, string> = {
  standard: '00000000-0000-4000-8000-000000000201',
  fastest: '00000000-0000-4000-8000-000000000202',
  limo: '00000000-0000-4000-8000-000000000203',
  vip: '00000000-0000-4000-8000-000000000204',
};

export const RIGA_ZONE_IDS: Record<RigaPilotDistrict, string> = {
  centre: '00000000-0000-4000-8000-000000000101',
  rix: '00000000-0000-4000-8000-000000000102',
  autoosta: '00000000-0000-4000-8000-000000000103',
  old_town: '00000000-0000-4000-8000-000000000104',
};

/**
 * Approximate hand-drawn rectangles — sanctioned by the ticket ("they're
 * config, editable later via #20"). Vecrīga deliberately overlaps centre;
 * zone-resolution precedence is #10's problem. Queue mode true only where the
 * anketa evidenced rank/queue culture (S7-2: RIX rank, Dina's autoosta queue).
 */
const ZONES: Record<
  RigaPilotDistrict,
  { name: string; ring: LatLng[]; queueModeEnabled: boolean }
> = {
  centre: {
    name: 'Rīgas centrs',
    ring: [
      { lat: 56.936, lng: 24.075 },
      { lat: 56.936, lng: 24.135 },
      { lat: 56.966, lng: 24.135 },
      { lat: 56.966, lng: 24.075 },
    ],
    queueModeEnabled: false,
  },
  rix: {
    name: 'Lidosta RIX',
    ring: [
      { lat: 56.908, lng: 23.95 },
      { lat: 56.908, lng: 23.995 },
      { lat: 56.935, lng: 23.995 },
      { lat: 56.935, lng: 23.95 },
    ],
    queueModeEnabled: true,
  },
  autoosta: {
    name: 'Rīgas autoosta',
    ring: [
      { lat: 56.941, lng: 24.108 },
      { lat: 56.941, lng: 24.122 },
      { lat: 56.949, lng: 24.122 },
      { lat: 56.949, lng: 24.108 },
    ],
    queueModeEnabled: true,
  },
  old_town: {
    name: 'Vecrīga',
    ring: [
      { lat: 56.943, lng: 24.095 },
      { lat: 56.943, lng: 24.115 },
      { lat: 56.953, lng: 24.115 },
      { lat: 56.953, lng: 24.095 },
    ],
    queueModeEnabled: false,
  },
};

/**
 * PLACEHOLDER RATES, fitted — not researched. The only real fare data that
 * exists is S5-1 (`centre → RIX €13`, `RIX → Teika €22`): €2.00 + €0.80/km +
 * €0.15/min reproduces the €13 centre→RIX trip at ~10.5 km / ~18 min. Only
 * `standard` has any evidence behind it; the other three are proportional
 * placeholders awaiting Atis's real numbers before any pilot.
 *
 * They live here, as rows, so #20 edits them without a deploy — nothing in
 * code may hardcode a rate. Unlike the platform settings below, a re-seed
 * still resets them: no screen edits them yet.
 */
const TARIFFS: Record<
  RideCategory,
  {
    baseCents: number;
    perKmCents: number;
    perMinuteCents: number;
    minimumFareCents: number;
  }
> = {
  standard: {
    baseCents: 200,
    perKmCents: 80,
    perMinuteCents: 15,
    minimumFareCents: 350,
  },
  fastest: {
    baseCents: 250,
    perKmCents: 95,
    perMinuteCents: 18,
    minimumFareCents: 400,
  },
  limo: {
    baseCents: 400,
    perKmCents: 140,
    perMinuteCents: 25,
    minimumFareCents: 700,
  },
  vip: {
    baseCents: 500,
    perKmCents: 175,
    perMinuteCents: 30,
    minimumFareCents: 900,
  },
};

/**
 * Idempotent: upserts keyed on the natural uniques, so re-runs converge instead
 * of duplicating; the `platform_config` and carrier rows are only created,
 * never overwritten. Caveat: only for seed-owned rows — if a same-name city or
 * same-slug zone pre-exists under a different id (e.g. created via the admin
 * panel, #20), the fixed-UUID exports above diverge from the actual rows.
 */
export async function seedRiga(db: Db): Promise<void> {
  await db
    .insert(cities)
    .values({ id: RIGA_CITY_ID, name: 'Rīga' })
    .onConflictDoUpdate({
      target: cities.name,
      set: { countryCode: 'LV', timezone: 'Europe/Riga' },
    });

  for (const slug of RIGA_PILOT_DISTRICTS) {
    const zone = ZONES[slug];
    const polygon = polygonToEwkt(zone.ring);
    await db
      .insert(geozones)
      .values({
        id: RIGA_ZONE_IDS[slug],
        cityId: RIGA_CITY_ID,
        slug,
        name: zone.name,
        polygon,
        queueModeEnabled: zone.queueModeEnabled,
      })
      .onConflictDoUpdate({
        target: [geozones.cityId, geozones.slug],
        set: {
          name: zone.name,
          polygon,
          queueModeEnabled: zone.queueModeEnabled,
        },
      });
  }

  // FIRST-RUN values, for a city with no row yet: commissionPct 15 and the €50
  // debt limit live HERE, not as column defaults — config, not constants
  // (launch decision 2026-08-03; the limit 2026-08-07). After the first run the
  // row belongs to the admin (`/admin/config`, #20), and a re-seed never
  // overwrites any of it.
  // Guarantees stay NULL until a pilot needs them.
  //
  // 5000 is €50 IN CENTS of debt before dispatch stops offering to a driver.
  // The limit only applies to debt carried from pre-#317 rides; on
  // card-only a balance only rises (#325 decides its future).
  // dispatchPhone is the number the tracking page's call button dials (#63):
  // a PLACEHOLDER until an admin sets the real dispatch line.
  // complaintsEmail (#326) is a placeholder too, set by hand (runbook §5.6):
  // `.invalid` never delivers mail.
  await db
    .insert(platformConfig)
    .values({
      id: RIGA_CONFIG_ID,
      cityId: RIGA_CITY_ID,
      commissionPct: 15,
      driverDebtLimitCents: 5000,
      dispatchPhone: '+37160000000',
      complaintsEmail: 'placeholder-sudzibas@example.invalid',
    })
    .onConflictDoNothing({ target: platformConfig.cityId });

  // One placeholder carrier (#319). A carrier can never be deleted, only
  // corrected, so this row must never pass for a real licence: the expiry is
  // in the past and the status is left at the default, `pending`. Do nothing
  // on any conflict (id or register number): a re-seed never overwrites a
  // correction, and never writes a version row.
  await db
    .insert(carriers)
    .values({
      id: RIGA_CARRIER_ID,
      legalName: 'Pilota pārvadātājs (paraugs)',
      registerNumber: '00000000000',
      vatStatus: 'not_registered',
      licenceNumber: 'PLACEHOLDER',
      licenceExpiresOn: '2000-01-01',
      licenceVerifiedBy: 'admin_document_check',
      licenceDocumentRef: 'PLACEHOLDER - no document',
    })
    .onConflictDoNothing();

  // Iterating RIDE_CATEGORIES (the shared const array) rather than the keys of
  // TARIFFS: adding a category to the enum without adding a rate card then
  // fails to TYPECHECK, instead of silently seeding one city three tariffs.
  for (const category of RIDE_CATEGORIES) {
    const tariff = TARIFFS[category];
    await db
      .insert(rideTariffs)
      .values({
        id: RIGA_TARIFF_IDS[category],
        cityId: RIGA_CITY_ID,
        category,
        ...tariff,
      })
      .onConflictDoUpdate({
        target: [rideTariffs.cityId, rideTariffs.category],
        set: tariff,
      });
  }
}
