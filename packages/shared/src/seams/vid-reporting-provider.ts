/**
 * Seam over VID's e-reporting API (#327, architecture K9): one completed ride's
 * frozen `Carriage` body, sent once. The api's outbox sweeper is the one
 * caller; the HTTP adapter (`HttpVidProvider` in the api) maps VID's answers
 * onto `VidReportResult` and never throws:
 *
 * | VID answer | result |
 * |---|---|
 * | 201 | `delivered` with VID's receipt |
 * | 409 (same content already held) | `duplicate` |
 * | 400 | `rejected`: never resent with the same body |
 * | 401 after one token refresh, 403 | `blocked`: the whole queue pauses |
 * | 429, timeout, network, 5xx | `retryable` |
 * | any other status (3xx, 404); auth call 4xx or malformed reply | `blocked` |
 * | auth call 429 or 5xx | `retryable` |
 *
 * `body` is sent byte for byte: VID keys its 409 on content, so a resend after a
 * lost response must be identical. `reason` is a short fixed code
 * (`http_400`, `http_403`), never a response body, which may echo the person
 * code and is stored in plain text.
 */
export interface VidReport {
  rideId: string;
  /** The carrier's register number; not read while only the platform credential exists (#327). */
  credentialRef: string;
  body: string;
}

export type VidReportResult =
  | { kind: 'delivered'; receipt: string }
  | { kind: 'duplicate' }
  | { kind: 'rejected'; reason: string }
  | { kind: 'retryable'; reason: string }
  | { kind: 'blocked'; reason: string };

export interface VidReportingProvider {
  report(report: VidReport): Promise<VidReportResult>;
}
