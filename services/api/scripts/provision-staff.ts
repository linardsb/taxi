/**
 * `provision:dispatcher` / `provision:admin` — upserts a `users` row with
 * `role='dispatcher'` or `role='admin'` for a phone number, so that phone can
 * sign in to the console (#18) or the admin panel (#20).
 * `provision:carrier` — gives a phone a `carrier` login for the carrier with
 * that register number (#323), through `provisionCarrierLogin`, the one
 * writer of `carrier_users`.
 *
 * This script is the ONLY staff-creation path, deliberately:
 * `SIGNUP_ROLES` excludes the staff and carrier roles (a phone may not claim
 * one for itself), the seed creates no users, and `AuthRepository.findOrCreate`
 * never upgrades an existing row's role — the stored role always wins over the
 * OTP request's. So the role must be written explicitly, here, by the operator.
 * After provisioning, the phone logs in through the ordinary OTP flow (the
 * console sends no role, so only an existing user signs in). An existing
 * rider, driver, dispatcher or admin row is re-roled to the staff role — the
 * output names the role it replaced. A `carrier` row is refused, and a carrier
 * login is never made from a row of another role (one phone, one role).
 *
 * NOT A TEST and not part of the app: a manual instrument, held to
 * `typecheck` and `lint` so it cannot rot, and kept out of `dist/` by
 * `tsconfig.build.json` — the same footing as mint-tracked-ride.ts.
 *
 * Run:  pnpm --filter @taxi/api provision:dispatcher +371XXXXXXXX [name]
 *       pnpm --filter @taxi/api provision:admin +371XXXXXXXX [name]
 *       pnpm --filter @taxi/api provision:carrier +371XXXXXXXX <register number> [name]
 *       (each package script passes the role as this file's first argument)
 *       (no `--` separator — pnpm 10 forwards it literally as an argument;
 *       DATABASE_URL from the environment, e.g. sourced from the root .env)
 */
import { createDb, users } from '@taxi/db';
import { phoneSchema } from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { maskPhone } from '../src/features/auth';
import { provisionCarrierLogin } from '../src/features/carriers';

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set — run from a shell that sourced the root .env',
    );
  }
  return url;
}

async function provisionCarrier(args: string[]): Promise<void> {
  const [phoneArg, registerNumber, nameArg] = args;
  if (!phoneArg || !registerNumber) {
    console.error(
      'usage: pnpm --filter @taxi/api provision:carrier +371XXXXXXXX <register number> [display name]',
    );
    process.exitCode = 1;
    return;
  }
  const phone = phoneSchema.parse(phoneArg);
  const masked = maskPhone(phone);

  const { db, pool } = createDb(databaseUrl());
  try {
    const result = await provisionCarrierLogin(db, {
      phone,
      registerNumber,
      ...(nameArg ? { displayName: nameArg } : {}),
    });
    switch (result.outcome) {
      case 'created':
      case 'unchanged':
        console.log(
          `${result.outcome} ${masked} (${result.userId}) as carrier for ${result.legalName} (${result.carrierId})`,
        );
        return;
      case 'carrier_not_found':
        console.error(
          `refused: no carrier has register number ${registerNumber}`,
        );
        break;
      case 'role_taken':
        console.error(
          `refused: ${masked} is already a ${result.role}; a carrier login needs its own phone`,
        );
        break;
      case 'linked_elsewhere':
        console.error(`refused: ${masked} is linked to another carrier`);
        break;
    }
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  const [roleArg, phoneArg, nameArg] = process.argv.slice(2);
  if (roleArg === 'carrier') return provisionCarrier(process.argv.slice(3));
  if (!phoneArg) {
    console.error(
      'usage: pnpm --filter @taxi/api provision:<dispatcher|admin> +371XXXXXXXX [display name]',
    );
    process.exitCode = 1;
    return;
  }
  const role = z.enum(['dispatcher', 'admin']).parse(roleArg);
  const phone = phoneSchema.parse(phoneArg);

  const { db, pool } = createDb(databaseUrl());
  try {
    const [existing] = await db
      .select({
        id: users.id,
        role: users.role,
        displayName: users.displayName,
      })
      .from(users)
      .where(eq(users.phone, phone))
      .limit(1);
    // Re-roling a carrier would leave its `carrier_users` link behind.
    if (existing?.role === 'carrier') {
      console.error(
        `refused: ${maskPhone(phone)} is a carrier login; a staff login needs its own phone`,
      );
      process.exitCode = 1;
      return;
    }

    const [row] = await db
      .insert(users)
      .values({
        phone,
        role,
        ...(nameArg ? { displayName: nameArg } : {}),
      })
      .onConflictDoUpdate({
        target: users.phone,
        // The explicit role write is the whole script — findOrCreate's
        // conflict branch deliberately never touches `role`.
        set: {
          role,
          ...(nameArg ? { displayName: nameArg } : {}),
        },
      })
      .returning({
        id: users.id,
        role: users.role,
        displayName: users.displayName,
      });

    if (!row) throw new Error('upsert returned no row');
    console.log(
      existing
        ? `updated ${maskPhone(phone)} (${row.id}): role ${existing.role} → ${row.role}` +
            (nameArg ? `, name → ${row.displayName ?? ''}` : '')
        : `created ${maskPhone(phone)} (${row.id}) as ${row.role}` +
            (row.displayName ? ` — ${row.displayName}` : ''),
    );
  } finally {
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
