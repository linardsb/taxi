import { z } from 'zod';

/**
 * The key that encrypts personal data at rest (#319), split out of
 * `env.schema.ts` like `sms-env.schema.ts`, for the same line budget.
 *
 * Required in EVERY environment, with no default: without it a person code
 * could only be stored in clear or not at all. Losing it is permanent for the
 * values it encrypted; `docs/runbooks/hetzner-deploy.md` §3.1 says what it
 * protects, where it lives and what a loss means.
 *
 * It stays a string here. `@nestjs/config` copies only strings, numbers and
 * booleans back into the process environment that `loadEnv()` re-parses, so a
 * transform to a Buffer would break the boot; `PersonalDataCipher` decodes it.
 */

/** The value committed to `.env.example`; production refuses it. */
export const PUBLISHED_PERSONAL_DATA_KEY = '0123456789abcdef'.repeat(4);

/** Names the remedy and never the received value. */
const KEY_MESSAGE =
  'PERSONAL_DATA_KEY must be 64 lowercase hex characters (32 bytes): openssl rand -hex 32';

export const personalDataEnvFields = {
  /** Lowercase only, so an upper-case copy of the published key cannot pass. */
  PERSONAL_DATA_KEY: z
    .string({ required_error: KEY_MESSAGE })
    .regex(/^[0-9a-f]{64}$/, KEY_MESSAGE),
};
