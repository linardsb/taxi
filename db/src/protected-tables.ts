/**
 * K1: the tables 35.² (5) protects, with the triggers that protect them
 * (migration 0018, #316; migrations 0021, 0023 and 0025, #319; migration 0030,
 * #327). `db/tests/protected-tables.test.ts`
 * is driven by these lists and checks every named trigger exists and is
 * enabled — including the `*_record_version` triggers, which write the
 * history of a corrected carrier, car or driver licence, so switching history
 * off fails it too.
 *
 * A table added here is also added to the `no-restricted-syntax` list in
 * `services/api/eslint.config.mjs`.
 */

/** Append-only: UPDATE (beyond guarded moves), DELETE and TRUNCATE raise. */
export const PROTECTED_TABLES = [
  {
    table: 'ride_events',
    triggers: ['ride_events_protect', 'ride_events_protect_truncate'],
  },
  {
    table: 'ride_offers',
    triggers: ['ride_offers_guard', 'ride_offers_protect_truncate'],
  },
  {
    table: 'carrier_versions',
    triggers: ['carrier_versions_protect', 'carrier_versions_protect_truncate'],
  },
  {
    table: 'vehicle_versions',
    triggers: ['vehicle_versions_protect', 'vehicle_versions_protect_truncate'],
  },
  {
    table: 'driver_licence_versions',
    triggers: [
      'driver_licence_versions_protect',
      'driver_licence_versions_protect_truncate',
    ],
  },
  {
    table: 'approval_decisions',
    triggers: [
      'approval_decisions_protect',
      'approval_decisions_protect_truncate',
    ],
  },
  {
    table: 'ride_snapshots',
    triggers: ['ride_snapshots_protect', 'ride_snapshots_protect_truncate'],
  },
] as const;

/**
 * Mutable for lifecycle (AP1) or correction, but DELETE and TRUNCATE raise,
 * and `rides.request` changes only inside an erasure (#320, migration 0034).
 */
export const DELETE_BLOCKED_TABLES = [
  {
    table: 'rides',
    triggers: ['rides_no_delete', 'rides_no_truncate', 'rides_request_guard'],
  },
  {
    table: 'carriers',
    triggers: [
      'carriers_no_delete',
      'carriers_no_truncate',
      'carriers_record_version',
    ],
  },
  {
    table: 'drivers',
    triggers: [
      'drivers_no_delete',
      'drivers_no_truncate',
      'drivers_record_version',
    ],
  },
  {
    table: 'vehicles',
    triggers: [
      'vehicles_no_delete',
      'vehicles_no_truncate',
      'vehicles_record_version',
    ],
  },
] as const;
