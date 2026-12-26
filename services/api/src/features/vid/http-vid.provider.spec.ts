import type { VidReportResult } from '@taxi/shared';
import { HttpVidProvider } from './http-vid.provider';

const CREDENTIAL = {
  baseUrl: 'https://vid.test',
  clientId: 'client-1',
  clientSecret: 'secret-1',
};

const AUTH_URL = 'https://vid.test/api/taxi/auth';
const CARRIAGE_URL = 'https://vid.test/api/taxi/carriage';

/**
 * The auth reply's shape, from the research doc (`access_token`, `token_type`
 * "bearer", `expires_in` int32 seconds). No real VID response has been
 * captured: there is no test access yet.
 */
const AUTH_OK = JSON.stringify({
  access_token: 'tok-1',
  token_type: 'bearer',
  expires_in: 3600,
});

interface Call {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  redirect: RequestRedirect | undefined;
  body: string;
}

/** One queued answer: a fresh Response per call (a body reads once), or a throw. */
type Answer = (() => Response) | { throws: Error };

const reply =
  (status: number, body: BodyInit | null = null): Answer =>
  () =>
    new Response(body, { status });

const auth200 = reply(200, AUTH_OK);

/** Answers each call with the next queued answer and records what it was sent. */
function fakeFetch(answers: Answer[]) {
  const calls: Call[] = [];
  const queue = [...answers];
  const fn = ((url: unknown, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method,
      headers: init?.headers as Record<string, string>,
      redirect: init?.redirect,
      body: init?.body as string,
    });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected call ${calls.length}`);
    if (typeof next !== 'function') return Promise.reject(next.throws);
    return Promise.resolve(next());
  }) as typeof fetch;
  return { fn, calls };
}

const REPORT = { rideId: 'ride-1', credentialRef: '40003000000', body: '{}' };

/** One report through a fresh provider, at `now` 0. */
async function reportOnce(
  answers: Answer[],
  body = REPORT.body,
): Promise<{ result: VidReportResult; calls: Call[] }> {
  const { fn, calls } = fakeFetch(answers);
  const result = await new HttpVidProvider(CREDENTIAL, fn, () => 0).report({
    ...REPORT,
    body,
  });
  return { result, calls };
}

describe('HttpVidProvider', () => {
  it('maps a 201 to delivered with the trimmed receipt, sent with the bearer token and no redirect following (expected)', async () => {
    // 201's string body, "Apstiprinājuma statusa kods", from the research doc.
    const { result, calls } = await reportOnce([
      auth200,
      reply(201, ' ABC123 '),
    ]);

    expect(result).toEqual({ kind: 'delivered', receipt: 'ABC123' });
    expect(calls).toHaveLength(2);
    const carriage = calls[1]!;
    expect(carriage.url).toBe(CARRIAGE_URL);
    expect(carriage.method).toBe('POST');
    expect(carriage.headers.Authorization).toBe('Bearer tok-1');
    expect(carriage.redirect).toBe('manual');
  });

  it('posts the stored body byte for byte, never re-serialized (edge)', async () => {
    // Two spaces and a non-ASCII letter: a JSON.parse/stringify round trip
    // would change both, and VID keys its 409 on content.
    const stored = '{"A":1,  "B":"ā"}';
    const { calls } = await reportOnce([auth200, reply(201, 'R1')], stored);

    expect(calls[1]!.body).toBe(stored);
  });

  it('authenticates with a form-encoded client-credentials POST, no redirect following (expected)', async () => {
    const { calls } = await reportOnce([auth200, reply(201, 'R1')]);

    const authCall = calls[0]!;
    expect(authCall.url).toBe(AUTH_URL);
    expect(authCall.method).toBe('POST');
    expect(authCall.body).toBe(
      'client_id=client-1&client_secret=secret-1&grant_type=client_credentials',
    );
    expect(authCall.redirect).toBe('manual');
  });

  it('maps 409 to duplicate, 400 to rejected without echoing the body, 403 to blocked (failure)', async () => {
    // 409's meaning ("Ieraksts ar identiskiem datiem jau izveidots.") is from
    // the research doc; the 400 body below is invented, echoing a person code.
    expect((await reportOnce([auth200, reply(409)])).result).toEqual({
      kind: 'duplicate',
    });

    const rejected = await reportOnce([
      auth200,
      reply(400, '{"error":"invalid personal code 12345678901"}'),
    ]);
    expect(rejected.result).toEqual({ kind: 'rejected', reason: 'http_400' });
    expect(JSON.stringify(rejected.result)).not.toContain('12345678901');

    expect((await reportOnce([auth200, reply(403)])).result).toEqual({
      kind: 'blocked',
      reason: 'http_403',
    });
  });

  it.each([
    [429, { kind: 'retryable', reason: 'http_429' }],
    [503, { kind: 'retryable', reason: 'http_503' }],
    [404, { kind: 'blocked', reason: 'http_404' }],
    [307, { kind: 'blocked', reason: 'http_307' }],
  ])('maps a carriage %i to %o (failure)', async (status, expected) => {
    const { result } = await reportOnce([auth200, reply(status)]);
    expect(result).toEqual(expected);
  });

  it('refreshes the token once on a carriage 401 and delivers the retry (edge)', async () => {
    const { result, calls } = await reportOnce([
      auth200,
      reply(401),
      auth200,
      reply(201, 'R1'),
    ]);

    expect(result).toEqual({ kind: 'delivered', receipt: 'R1' });
    expect(calls.map((c) => c.url)).toEqual([
      AUTH_URL,
      CARRIAGE_URL,
      AUTH_URL,
      CARRIAGE_URL,
    ]);
  });

  it('gives up as blocked after a second carriage 401 (failure)', async () => {
    const { result, calls } = await reportOnce([
      auth200,
      reply(401),
      auth200,
      reply(401),
    ]);

    expect(result).toEqual({ kind: 'blocked', reason: 'http_401' });
    expect(calls).toHaveLength(4);
  });

  it('reuses the token until expires_in minus the 60 s margin, then authenticates again (edge)', async () => {
    // `derived`: 3600 s × 1000 − 60_000 ms = 3_540_000 ms after the auth at 0.
    let nowMs = 0;
    const { fn, calls } = fakeFetch([
      auth200,
      reply(201, 'R1'),
      reply(201, 'R2'),
      auth200,
      reply(201, 'R3'),
    ]);
    const provider = new HttpVidProvider(CREDENTIAL, fn, () => nowMs);

    await provider.report(REPORT);
    nowMs = 3_539_999;
    await provider.report(REPORT);
    nowMs = 3_540_000;
    await provider.report(REPORT);

    expect(calls.map((c) => c.url)).toEqual([
      AUTH_URL,
      CARRIAGE_URL,
      CARRIAGE_URL,
      AUTH_URL,
      CARRIAGE_URL,
    ]);
  });

  it.each([
    ['auth 401', reply(401), { kind: 'blocked', reason: 'auth_http_401' }],
    ['auth 429', reply(429), { kind: 'retryable', reason: 'auth_http_429' }],
    [
      'auth 200 with an empty access_token',
      reply(200, JSON.stringify({ access_token: '' })),
      { kind: 'blocked', reason: 'auth_malformed' },
    ],
    [
      'auth 200 with a non-JSON body',
      reply(200, 'not json'),
      { kind: 'blocked', reason: 'auth_malformed' },
    ],
  ])(
    'answers %s without making the carriage call (failure)',
    async (_label, authAnswer, expected) => {
      const { result, calls } = await reportOnce([authAnswer]);

      expect(result).toEqual(expected);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe(AUTH_URL);
    },
  );

  it.each([
    [
      'a TypeError',
      new TypeError('fetch failed'),
      { kind: 'retryable', reason: 'network' },
    ],
    [
      'a DOMException named TimeoutError',
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
      { kind: 'retryable', reason: 'timeout' },
    ],
  ])(
    'maps a fetch that throws %s to retryable (failure)',
    async (_label, thrown, expected) => {
      const { result } = await reportOnce([{ throws: thrown }]);
      expect(result).toEqual(expected);
    },
  );

  it('answers an auth 200 whose body is cut off mid-read as retryable network, without the carriage call (failure)', async () => {
    // A body cut off mid-read is a transport failure, not a malformed reply.
    const cutOff = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"access_'));
            controller.error(new TypeError('terminated'));
          },
        }),
        { status: 200 },
      );

    const { result, calls } = await reportOnce([cutOff]);

    expect(result).toEqual({ kind: 'retryable', reason: 'network' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(AUTH_URL);
  });

  it('answers retryable receipt_unread when a 201 body cannot be read (failure)', async () => {
    const unreadable = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('connection reset'));
          },
        }),
        { status: 201 },
      );

    const { result } = await reportOnce([auth200, unreadable]);

    expect(result).toEqual({ kind: 'retryable', reason: 'receipt_unread' });
  });
});
