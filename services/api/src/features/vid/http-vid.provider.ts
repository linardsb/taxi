import type {
  VidReport,
  VidReportingProvider,
  VidReportResult,
} from '@taxi/shared';
import { z } from 'zod';
import type { VidCredential } from '../../common/config/vid-env.schema';

/**
 * Each call is abandoned after this long (`expected`, the value
 * `bulkgate-sms.provider.ts` uses). A 401 sequence is up to 4 calls, so one row
 * can hold a sweep up to 40 s (`derived`: 4 × 10 s); the sweeper's `running`
 * flag stops a second sweep overlapping it.
 */
const VID_HTTP_TIMEOUT_MS = 10_000;

/** A token is dropped this long before VID says it expires (`expected`; the research doc says "minus a margin"). */
const VID_TOKEN_MARGIN_MS = 60_000;

const tokenReplySchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});

/** A carriage call answered 401: the token is refreshed once before giving up. */
const UNAUTHORIZED = Symbol('unauthorized');

/**
 * VID's e-reporting API behind the `VidReportingProvider` seam (#327, K9).
 * Answers map onto `VidReportResult` per the seam's table; the sweeper owns
 * every decision about retry timing, pausing and dead letters, so this class
 * only maps and never throws.
 *
 * - One platform credential and one cached token: `credentialRef` is not read
 *   (Linards, 26 Dec, platform login only).
 * - `body` is posted exactly as stored, never parsed or re-serialized: VID keys
 *   its 409 on content, and Riga time and euros were frozen into it at
 *   completion (`vid-carriage.ts`).
 * - `redirect: 'manual'`: a followed 307/308 would re-POST the body, which
 *   carries the person code, to whatever host the redirect names. The 3xx is
 *   answered `blocked` instead.
 * - `reason` is only the fixed codes below, never a response body, header or
 *   `error.message`, and this class never logs: the sweeper logs the reason.
 *
 * Plain `fetch`, injectable, as `BulkGateSmsProvider` does; `now` is
 * injectable for the token's expiry.
 */
export class HttpVidProvider implements VidReportingProvider {
  private token: { value: string; expiresAtMs: number } | undefined;

  constructor(
    private readonly credential: VidCredential,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async report({ body }: VidReport): Promise<VidReportResult> {
    const first = await this.sendCarriage(body);
    if (first !== UNAUTHORIZED) return first;
    this.token = undefined;
    const second = await this.sendCarriage(body);
    return second === UNAUTHORIZED
      ? { kind: 'blocked', reason: 'http_401' }
      : second;
  }

  private async sendCarriage(
    body: string,
  ): Promise<VidReportResult | typeof UNAUTHORIZED> {
    const token = await this.currentToken();
    if (typeof token !== 'string') return token;
    const res = await this.post('/api/taxi/carriage', body, {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    });
    if (!(res instanceof Response)) return res;
    if (res.status === 201) {
      try {
        return { kind: 'delivered', receipt: (await res.text()).trim() };
      } catch {
        // The resend gets 409, which the sweeper reads as `delivered`.
        return { kind: 'retryable', reason: 'receipt_unread' };
      }
    }
    discard(res);
    switch (res.status) {
      case 401:
        return UNAUTHORIZED;
      case 409:
        return { kind: 'duplicate' };
      case 400:
        return { kind: 'rejected', reason: 'http_400' };
      default:
        return failure(res.status, 'http_');
    }
  }

  /** The cached token, a fresh one, or the auth call's failure. */
  private async currentToken(): Promise<string | VidReportResult> {
    if (this.token && this.now() < this.token.expiresAtMs)
      return this.token.value;
    const { clientId, clientSecret } = this.credential;
    // Form-encoded per OAuth's client-credentials grant (RFC 6749 §4.4): the
    // research doc names the fields, not the content type (`expected` until
    // VID test access, #328).
    const res = await this.post(
      '/api/taxi/auth',
      new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'client_credentials',
      }).toString(),
      { 'Content-Type': 'application/x-www-form-urlencoded' },
    );
    if (!(res instanceof Response)) return res;
    if (!res.ok) {
      discard(res);
      return failure(res.status, 'auth_http_');
    }
    // Reading the body can fail like the call itself (reset, timeout);
    // only a body that arrived and does not parse is `auth_malformed`.
    let text: string;
    try {
      text = await res.text();
    } catch (error) {
      return transportFailure(error);
    }
    let reply: z.infer<typeof tokenReplySchema>;
    try {
      reply = tokenReplySchema.parse(JSON.parse(text));
    } catch {
      return { kind: 'blocked', reason: 'auth_malformed' };
    }
    this.token = {
      value: reply.access_token,
      expiresAtMs: this.now() + reply.expires_in * 1000 - VID_TOKEN_MARGIN_MS,
    };
    return reply.access_token;
  }

  /** One POST; a thrown `fetch` becomes `retryable`. */
  private async post(
    path: string,
    body: string,
    headers: Record<string, string>,
  ): Promise<Response | VidReportResult> {
    try {
      return await this.fetchFn(`${this.credential.baseUrl}${path}`, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(VID_HTTP_TIMEOUT_MS),
      });
    } catch (error) {
      return transportFailure(error);
    }
  }
}

/**
 * A call or body read that failed in transit: always worth retrying.
 * `AbortSignal.timeout` rejects with a `DOMException`, which is not an `Error`
 * across realms (jest's sandbox), so its name decides.
 */
function transportFailure(error: unknown): VidReportResult {
  const timedOut =
    error instanceof DOMException && error.name === 'TimeoutError';
  return { kind: 'retryable', reason: timedOut ? 'timeout' : 'network' };
}

/**
 * 429 and 5xx are worth retrying; any other status (403, 3xx, 404) is
 * configuration or access, so the queue pauses rather than dead-lettering
 * every row.
 */
function failure(status: number, prefix: string): VidReportResult {
  const reason = `${prefix}${status}`;
  return status === 429 || (status >= 500 && status <= 599)
    ? { kind: 'retryable', reason }
    : { kind: 'blocked', reason };
}

/** Frees the connection for the next row when only the status is read. */
function discard(res: Response): void {
  res.body?.cancel().catch(() => undefined);
}
