import { createDb, erasureRequests, users, type Db } from '@taxi/db';
import { eq } from 'drizzle-orm';
import { eraseRider } from './erase-rider';

/** One `erasure_requests` row as the runbook's export writes it (§6.3). */
export interface ErasureFileRow {
  userId: string;
  erasedAt: Date;
  addressesErased: boolean;
}

/**
 * Re-applies erasures after a restore from backup (#320, runbook §6.3). The
 * dump can predate an erasure, so the operator exports `erasure_requests`
 * before dropping the database and pipes that file in here after
 * `migrate-run`.
 *
 * Inserts each file row whose user exists in the restored database, keeping
 * the file's `erased_at`, then runs `eraseRider` for EVERY `erasure_requests`
 * row, each in its own transaction, with that row's own address flag. Safe to
 * run twice: `eraseRider` is idempotent.
 */
export async function reapplyErasures(
  db: Db,
  fromFile: ErasureFileRow[],
): Promise<{ applied: number; skippedUnknownUser: number }> {
  let skippedUnknownUser = 0;
  for (const row of fromFile) {
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, row.userId))
      .limit(1);
    if (!user) {
      skippedUnknownUser += 1;
      continue;
    }
    await db.insert(erasureRequests).values(row).onConflictDoNothing();
  }

  const all = await db.select().from(erasureRequests);
  for (const row of all) {
    await db.transaction((tx) =>
      eraseRider(tx, row.userId, { eraseAddresses: row.addressesErased }),
    );
  }
  return { applied: all.length, skippedUnknownUser };
}

/** psql's `\copy … with (format csv)`: `user_id,erased_at,addresses_erased`, booleans as `t`/`f`. */
export function parseErasureCsv(text: string): ErasureFileRow[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [userId, erasedAtText, flag] = line.split(',');
      const erasedAt = new Date(erasedAtText ?? '');
      if (
        !userId ||
        Number.isNaN(erasedAt.getTime()) ||
        (flag !== 't' && flag !== 'f')
      ) {
        throw new Error(`unreadable erasure row: ${line}`);
      }
      return { userId, erasedAt, addressesErased: flag === 't' };
    });
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * `node dist/features/privacy/reapply-erasures.js < erasures.csv`. Same shape
 * as `db/src/migrate-run.ts`: dev-default URL, `pool.end()` in `finally`,
 * non-zero exit on any error.
 */
async function main(): Promise<void> {
  const url =
    process.env.DATABASE_URL ?? 'postgres://taxi:taxi@localhost:5432/taxi';
  const rows = parseErasureCsv(await readStdin());
  const { db, pool } = createDb(url);
  try {
    const result = await reapplyErasures(db, rows);
    console.log(
      `Erasures re-applied: ${result.applied}; file rows with no user: ${result.skippedUnknownUser}`,
    );
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
