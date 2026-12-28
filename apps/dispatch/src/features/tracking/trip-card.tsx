import {
  formatEur,
  formatMessage,
  spaced,
  type Language,
  type MessageKey,
  type TrackingView,
} from '@taxi/shared';
import type { CSSProperties, ReactNode } from 'react';
import { visuallyHidden } from '@/visually-hidden';

const AVATAR_PX = 56;

/**
 * A plate or register number: as stored for the eye, spelled out for a screen
 * reader. Hidden text rather than an `aria-label`, which a plain `<span>` may
 * not carry (see `QueueChip` in `zone-grid.tsx`).
 */
function Code({ value }: Readonly<{ value: string }>) {
  return (
    <>
      <span aria-hidden="true">{value}</span>
      <span style={visuallyHidden}>{spaced(value)}</span>
    </>
  );
}

/** Decorative: the driver's name is in the list below. */
function Avatar({
  name,
  photoUrl,
}: Readonly<{ name: string | null; photoUrl: string | null }>) {
  if (photoUrl) {
    return (
      // Plain <img>: driver photos have no known host list yet (#20 owns
      // uploads), and next/image requires one.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt=""
        width={AVATAR_PX}
        height={AVATAR_PX}
        style={{ borderRadius: '50%', objectFit: 'cover' }}
      />
    );
  }
  if (name === null) return null;
  return (
    <span
      aria-hidden="true"
      style={{
        width: AVATAR_PX,
        height: AVATAR_PX,
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--color-accent)',
        color: 'var(--color-accent-fg)',
        fontSize: 'var(--font-size-lg)',
      }}
    >
      {name.charAt(0)}
    </span>
  );
}

/**
 * Who drives the rider, for which carrier, in which car, at what price and
 * rates, from where to where (#326, MK 541 p. 8): the rider app's trip card for
 * a rider who has only the link. It shows what the api sent and never asks how
 * the ride was booked: no `trip` means no price and no addresses.
 *
 * By ear the heading is one summary (driver, plate, price), then the list reads
 * field by field. Nothing here is a live region: the page's status line is the
 * one speaker, and this card is rendered again on every 5 s poll.
 */
export function TrackingTripCard({
  lang,
  card,
}: Readonly<{ lang: Language; card: TrackingView['card'] }>) {
  const { trip, rates, assigned } = card;
  const t = (key: MessageKey, params?: Record<string, string>) =>
    formatMessage(lang, key, params);
  const unknown = t('rider.trip.unknown');
  const code = (value: string | null) =>
    value === null ? unknown : <Code value={value} />;

  const row = (label: MessageKey, value: ReactNode, style?: CSSProperties) => (
    <div>
      <dt
        style={{
          color: 'var(--color-fg-muted)',
          fontSize: 'var(--font-size-sm)',
        }}
      >
        {t(label)}
      </dt>
      <dd style={{ margin: 0, ...style }}>{value}</dd>
    </div>
  );

  const summary = [
    assigned
      ? t('rider.trip.summary', {
          driver: assigned.driverName ?? unknown,
          plate: assigned.plate === null ? unknown : spaced(assigned.plate),
        })
      : t('rider.trip.no_driver'),
    ...(trip
      ? [t('rider.book.quote_total', { total: formatEur(trip.totalCents) })]
      : []),
  ].join('. ');

  return (
    <section
      style={{
        display: 'grid',
        gap: 'var(--spacing-sm)',
        padding: 'var(--spacing-md)',
        borderRadius: 'var(--radius-lg)',
        background: 'var(--color-bg-surface)',
        border: '1px solid var(--color-border)',
        fontSize: 'var(--font-size-md)',
        // An address or a carrier's name can be one long word.
        overflowWrap: 'anywhere',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--spacing-md)',
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: 'var(--font-size-lg)',
            fontWeight: 600,
          }}
        >
          {t('rider.trip.title')}
          <span style={visuallyHidden}>. {summary}</span>
        </h2>
        {assigned && (
          <Avatar
            name={assigned.driverName}
            photoUrl={assigned.driverPhotoUrl}
          />
        )}
      </div>
      {!assigned && <p style={{ margin: 0 }}>{t('rider.trip.no_driver')}</p>}
      <dl style={{ display: 'grid', gap: 'var(--spacing-sm)', margin: 0 }}>
        {assigned && (
          <>
            {row('rider.trip.carrier', assigned.carrierName ?? unknown)}
            {row(
              'rider.trip.carrier_number',
              code(assigned.carrierRegisterNumber),
            )}
            {row('rider.trip.driver', assigned.driverName ?? unknown)}
            {row(
              'rider.trip.driver_number',
              code(assigned.driverRegisterNumber),
            )}
            {/* The largest value: it is what the rider matches at the kerb. */}
            {row('rider.trip.plate', code(assigned.plate), {
              fontSize: 'var(--font-size-lg)',
              fontWeight: 700,
            })}
          </>
        )}
        {trip && row('rider.trip.price', formatEur(trip.totalCents))}
        {row(
          'rider.trip.rates',
          t('rider.trip.rates_value', {
            base: formatEur(rates.baseCents),
            km: formatEur(rates.perKmCents),
            minute: formatEur(rates.perMinuteCents),
            minimum: formatEur(rates.minimumFareCents),
          }),
        )}
        {trip && row('rider.book.pickup_label', trip.pickup)}
        {trip && row('rider.book.dropoff_label', trip.destination)}
      </dl>
    </section>
  );
}
