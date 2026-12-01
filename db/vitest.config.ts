import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    maxWorkers: 4,
    // Every file shares one taxi_test DB. protected-tables' `TRUNCATE vehicles
    // CASCADE` deadlocked (40P01) against schema-constraints' `INSERT INTO
    // rides` FK check when the files ran in parallel: Postgres log, 2 of 3
    // gate runs on 4d9b399. One file at a time removes the interleaving.
    fileParallelism: false,
    include: ['tests/**/*.test.ts'],
    globalSetup: ['./tests/global-setup.ts'],
  },
});
