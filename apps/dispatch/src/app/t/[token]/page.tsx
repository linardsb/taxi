import {
  formatMessage,
  LANGUAGES,
  trackingViewSchema,
  type Language,
  type TrackingView,
} from '@taxi/shared';
import type { Metadata } from 'next';
import { TrackingRules } from '@/features/tracking/rules';
import { TrackingLive } from '@/features/tracking/tracking-map';
import { StatusScreen } from '@/features/tracking/states';

/**
 * The no-login live-tracking page (#63) — deliberately boring: server-rendered
 * status, one client island (trip card, map and the 5 s poll), then the call to
 * dispatch and the rules, which open in place without JavaScript (#326). One
 * page serves phone-booked riders, share-trip (#17) and blind riders' sighted
 * assistants.
 *
 * Friction audit (plan UX section): intent→done = 1 tap (open the SMS link);
 * zero decisions on the page itself. The rules are one more tap: they are long
 * and rarely needed.
 */

type Params = Promise<{ token: string }>;
type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** `?lang` values are `string | string[] | undefined` — normalize, default lv. */
function langFrom(searchParams: Awaited<SearchParams>): Language {
  const raw = Array.isArray(searchParams.lang)
    ? searchParams.lang[0]
    : searchParams.lang;
  return LANGUAGES.find((l) => l === raw) ?? 'lv';
}

const API_URL = () => process.env.API_URL ?? 'http://localhost:3001';

export async function generateMetadata({
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}): Promise<Metadata> {
  return {
    title: formatMessage(langFrom(await searchParams), 'page.title'),
    /**
     * NEVER INDEXED (#247). The token in the path is the whole authorization —
     * no login, and the page renders the driver's name, the vehicle plate and
     * a live position, plus both addresses when the ride was booked by phone
     * (#326). An indexed URL is a leaked credential that anyone can search for,
     * and #136 took this surface from one shape to three (`/t/`, `/r/`, `/e/`),
     * all serving this page.
     *
     * `follow: false` as well as `index: false`: the page links out to `tel:`
     * and to its own other languages, and there is no reason to hand a crawler
     * the second and third spelling of a live token.
     *
     * This is the after-the-fetch half. `app/robots.ts` is the before-the-
     * fetch half, and neither replaces the other — a crawler must load the
     * page, token and all, to read this tag.
     */
    robots: { index: false, follow: false },
  };
}

export default async function TrackingPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { token } = await params;
  const lang = langFrom(await searchParams);

  let view: TrackingView | null = null;
  let failure: 'not_found' | 'expired' | 'throttled' | 'api_down' | null = null;
  try {
    const res = await fetch(
      `${API_URL()}/track/${encodeURIComponent(token)}`,
      { cache: 'no-store' }, // per-request freshness — this page is live data
    );
    if (res.status === 404) failure = 'not_found';
    else if (res.status === 410) failure = 'expired';
    // 429 BEFORE the generic !res.ok: the token-scoped throttle (#94) is the
    // system working, not the system down, and `api_down` renders "connection
    // lost" — telling a rider the platform is broken while their ride is fine.
    // Share-trip (#17) reuses one token across viewers, so this is reachable
    // by ordinary use, not just by a script.
    else if (res.status === 429) failure = 'throttled';
    else if (!res.ok) failure = 'api_down';
    else view = trackingViewSchema.parse(await res.json());
  } catch {
    failure = 'api_down';
  }

  if (
    failure === 'not_found' ||
    failure === 'expired' ||
    failure === 'throttled'
  ) {
    // Deliberately NO retry link on `throttled`, unlike `api_down` below: the
    // retry there is a full reload, which spends another request against the
    // same window and makes the thing it is recovering from worse. The message
    // says to wait; a manual reload is still available and is one deliberate
    // act rather than an inviting button.
    const message =
      failure === 'expired'
        ? 'page.expired'
        : failure === 'throttled'
          ? 'page.too_many_viewers'
          : 'page.not_found';
    return <StatusScreen lang={lang} message={formatMessage(lang, message)} />;
  }
  if (failure !== null || view === null) {
    // API down: the page cannot know anything — one line and a retry link
    // (a full reload IS the retry; there is no client state to preserve).
    return (
      <main
        lang={lang}
        className="tracking"
        style={{
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 'var(--spacing-md)',
          padding: 'var(--spacing-lg)',
          background: 'var(--color-bg)',
          color: 'var(--color-fg)',
        }}
      >
        <h1 style={{ fontSize: 'var(--font-size-lg)', textAlign: 'center' }}>
          {formatMessage(lang, 'page.connection_lost', { time: '—' })}
        </h1>
        <a
          href={`/t/${token}?lang=${lang}`}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 44,
            padding: 'var(--spacing-sm) var(--spacing-lg)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-accent)',
            color: 'var(--color-accent-fg)',
            textDecoration: 'none',
            fontSize: 'var(--font-size-md)',
          }}
        >
          {formatMessage(lang, 'page.retry')}
        </a>
      </main>
    );
  }

  return (
    <main
      lang={lang}
      className="tracking"
      style={{
        maxWidth: 480,
        margin: '0 auto',
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--spacing-lg)',
        padding: 'var(--spacing-lg)',
        background: 'var(--color-bg)',
        color: 'var(--color-fg)',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 'var(--spacing-md)',
        }}
      >
        <h1 style={{ margin: 0, fontSize: 'var(--font-size-lg)' }}>
          {formatMessage(lang, 'page.title')}
        </h1>
        <nav style={{ display: 'flex', gap: 'var(--spacing-sm)' }}>
          {LANGUAGES.filter((l) => l !== lang).map((l) => (
            <a
              key={l}
              href={`/t/${token}?lang=${l}`}
              lang={l}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                minWidth: 44,
                minHeight: 44,
                color: 'var(--color-fg-muted)',
                fontSize: 'var(--font-size-sm)',
                textTransform: 'uppercase',
              }}
            >
              {l}
            </a>
          ))}
        </nav>
      </header>

      <TrackingLive token={token} lang={lang} initial={view} />

      <a
        href={`tel:${view.dispatchPhone}`}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 48, // ≥44 px hard rule, with margin
          padding: 'var(--spacing-sm) var(--spacing-lg)',
          borderRadius: 'var(--radius-md)',
          background: 'var(--color-accent)',
          color: 'var(--color-accent-fg)',
          textDecoration: 'none',
          fontSize: 'var(--font-size-md)',
          fontWeight: 600,
        }}
      >
        {formatMessage(lang, 'page.call_dispatch')}
      </a>

      {/* Outside the island, so it stays when the live part turns into the
          "link expired" notice. */}
      <TrackingRules lang={lang} email={view.card.complaintsEmail} />
    </main>
  );
}
