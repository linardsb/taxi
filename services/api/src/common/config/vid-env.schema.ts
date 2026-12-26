import { z } from 'zod';

/**
 * VID's e-reporting credential (#327), split out of `env.schema.ts` like
 * `sms-env.schema.ts`, for the same line budget.
 *
 * One platform credential, all three keys or none, in EVERY environment
 * (Linards, 26 Dec: platform login only; per-carrier credentials do not exist
 * yet). Complete, the api binds `HttpVidProvider`; unset, it binds
 * `UnconfiguredVidProvider`, which sends nothing. A partial group refuses boot
 * rather than leaving VID unbound while the operator thinks it is configured.
 *
 * Not in `SECRET_KEYS`, for the reason `STRIPE_SECRET_KEY` is not: VID
 * generates the secret and the template commits it empty, so there is no
 * published value to refuse and no length of ours to enforce.
 */

const optionalBlankIsUnset = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : v));

/** A bare origin: the adapter appends `/api/taxi/...` itself. */
const BASE_URL_SHAPE = /^https:\/\/[a-z0-9.-]+(:\d+)?$/;

export const vidEnvFields = {
  /** No default: the production host is unknown; VID's test host is `https://edstest.vid.gov.lv`. */
  VID_BASE_URL: optionalBlankIsUnset.refine(
    (v) => v === undefined || BASE_URL_SHAPE.test(v),
    {
      message:
        'VID_BASE_URL must be a bare https origin with no path or trailing slash, e.g. https://edstest.vid.gov.lv',
    },
  ),
  VID_CLIENT_ID: optionalBlankIsUnset,
  VID_CLIENT_SECRET: optionalBlankIsUnset,
};

const VID_KEYS = [
  'VID_BASE_URL',
  'VID_CLIENT_ID',
  'VID_CLIENT_SECRET',
] as const;

/** The slice of a parsed env this module reads. */
export type VidEnvValues = Partial<Record<(typeof VID_KEYS)[number], string>>;

/**
 * The all-or-none check. Belongs ABOVE `env.schema.ts`'s production gate, as
 * `checkSmsCredentialGroups` does: a partial group is wrong everywhere.
 */
export function checkVidCredentialGroup(
  env: VidEnvValues,
  ctx: z.RefinementCtx,
): void {
  const set = VID_KEYS.filter((k) => env[k] !== undefined);
  if (set.length === 0 || set.length === VID_KEYS.length) return;
  for (const k of VID_KEYS.filter((k) => env[k] === undefined)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [k],
      message: `${k} is missing: VID_* must be set all together or not at all (a partial group leaves VID unbound).`,
    });
  }
}

export interface VidCredential {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

/** The whole group, or `undefined`: the one answer to "is VID configured". */
export function vidCredentialOf(env: VidEnvValues): VidCredential | undefined {
  const { VID_BASE_URL, VID_CLIENT_ID, VID_CLIENT_SECRET } = env;
  if (!VID_BASE_URL || !VID_CLIENT_ID || !VID_CLIENT_SECRET) return undefined;
  return {
    baseUrl: VID_BASE_URL,
    clientId: VID_CLIENT_ID,
    clientSecret: VID_CLIENT_SECRET,
  };
}
