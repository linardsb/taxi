import { Inject, Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { APP_ENV, type Env } from '../config/env.schema';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypts personal data for storage under `PERSONAL_DATA_KEY` (#319, K3).
 *
 * Format: `v1.<keyId>.<iv>.<ciphertext>.<tag>`, the last three base64url.
 * PERMANENT: history rows cannot be updated, so a value once written is never
 * re-encrypted. Each value therefore names the key that wrote it: `keyId` is
 * the first 8 hex characters of SHA-256 over the key's 32 bytes.
 *
 * Text in, text out, with no knowledge of what the text is. It neither logs
 * nor puts a key or a plaintext in an error; the caller reports a `null`.
 */
@Injectable()
export class PersonalDataCipher {
  private readonly key: Buffer;
  private readonly keyId: string;

  constructor(@Inject(APP_ENV) env: Env) {
    this.key = Buffer.from(env.PERSONAL_DATA_KEY, 'hex');
    this.keyId = createHash('sha256')
      .update(this.key)
      .digest('hex')
      .slice(0, 8);
  }

  /** A fresh random IV each time, so equal texts give different values. */
  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv, {
      authTagLength: TAG_BYTES,
    });
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return [
      VERSION,
      this.keyId,
      ...[iv, ciphertext, cipher.getAuthTag()].map((b) =>
        b.toString('base64url'),
      ),
    ].join('.');
  }

  /** `null` for anything this key did not write: another key or version, or a damaged value. */
  decrypt(stored: string): string | null {
    const [version, keyId, iv, ciphertext, tag, ...rest] = stored.split('.');
    if (version !== VERSION || keyId !== this.keyId) return null;
    if (!iv || !ciphertext || !tag || rest.length > 0) return null;
    try {
      const decipher = createDecipheriv(
        ALGORITHM,
        this.key,
        Buffer.from(iv, 'base64url'),
        { authTagLength: TAG_BYTES },
      );
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      // The tag does not verify, or is not 16 bytes.
      return null;
    }
  }
}
