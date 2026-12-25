// @ts-check
import base from '@taxi/config/eslint/base.mjs';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  ...base,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Nest's testing utilities and the Drizzle query builders are typed loosely
      // enough that the escape hatch stays open here, and only here.
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    // #316 (K1, option E3), extended by #319: protected records are never
    // deleted from app code.
    // This list mirrors `PROTECTED_TABLES` + `DELETE_BLOCKED_TABLES` in
    // `@taxi/db` (db/src/protected-tables.ts) — a table added there is added here.
    // The database triggers (migrations 0018, 0021, 0023, 0025, 0030) are the guarantee; this is the
    // earlier, louder signal.
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.property.name='delete'][arguments.0.name=/^(rides|carriers|drivers|vehicles|rideEvents|rideOffers|carrierVersions|vehicleVersions|driverLicenceVersions|approvalDecisions|rideSnapshots)$/]",
          message:
            'Protected record (#316, #319, #327, K1): rides/carriers/drivers/vehicles are never deleted; ride_events/ride_offers/carrier_versions/vehicle_versions/driver_licence_versions/approval_decisions/ride_snapshots are append-only. Retire, correct or append instead.',
        },
      ],
    },
  },
);
