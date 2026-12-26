/**
 * `erase:rider` — erases one rider's personal data (#320, GDPR art. 17) by
 * calling `POST /admin/riders/:id/erasure` as an admin. The operator's step
 * in runbook §6.4; there is no admin screen for it yet.
 *
 * Goes through the api rather than the database, so the endpoint's checks
 * (an admin token, a rider, no open ride) are the only path to an erasure.
 * The admin token comes from `ADMIN_TOKEN` in the environment, never an
 * argument, so it stays out of shell history.
 *
 * NOT A TEST and not part of the app: a manual instrument, held to
 * `typecheck` and `lint` so it cannot rot, and kept out of `dist/` by
 * `tsconfig.build.json` — the same footing as provision-staff.ts.
 *
 * Run:  ADMIN_TOKEN=<token> pnpm --filter @taxi/api erase:rider <api-base-url> <rider-user-id>
 */
const USAGE =
  'usage: ADMIN_TOKEN=<token> pnpm --filter @taxi/api erase:rider <api-base-url> <rider-user-id>';

async function main(): Promise<void> {
  const [baseUrl, riderId] = process.argv.slice(2);
  const token = process.env.ADMIN_TOKEN;
  if (!baseUrl || !riderId || !token) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  const url = `${baseUrl.replace(/\/+$/, '')}/admin/riders/${encodeURIComponent(riderId)}/erasure`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  const body = await res.text();
  if (!res.ok) {
    console.error(`refused: ${res.status} ${body}`);
    process.exitCode = 1;
    return;
  }
  console.log(body);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
