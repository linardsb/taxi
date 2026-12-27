'use client';

import {
  carrierDriverSchema,
  carrierTripPageSchema,
  formatEur,
  formatMessage,
  REASON_LABEL_KEYS,
  TRIP_STATUS_LABEL_KEYS,
  type CarrierDriver,
  type CarrierTrip,
  type MessageKey,
} from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  alertStyle,
  fieldStyle,
  inputStyle,
  statusStyle,
} from '@/features/admin-drivers';
import {
  AdminApiError,
  AdminAuthExpiredError,
  adminFetch,
} from '@/features/admin-shell';
import { clearSession } from '@/features/auth';
import { ExportTripsButton } from './export-trips-button';
import { buttonStyle } from './styles';
import { tripQuery, type TripFilter } from './trip-query';

const t = (key: MessageKey) => formatMessage('lv', key);

const driverListSchema = z.array(carrierDriverSchema);

/** Today and 29 days before it, in Riga: the last 30 days, both inclusive. */
export function defaultRange(now: Date): { from: string; to: string } {
  const to = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Riga',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [year, month, day] = to.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const from = new Date(Date.UTC(year, month - 1, day - 29))
    .toISOString()
    .slice(0, 10);
  return { from, to };
}

/** One request: the applied filters, the page cursor, and a retry counter. */
interface Query {
  filter: TripFilter;
  before: string | null;
  nonce: number;
}

/** The trips shown so far for `query.filter`, and how the last request went. */
interface Loaded {
  query: Query;
  trips: CarrierTrip[];
  nextBefore: string | null;
  error: MessageKey | null;
}

const cellStyle: React.CSSProperties = {
  padding: 'var(--spacing-sm)',
  borderBottom: '1px solid var(--color-border)',
  textAlign: 'left',
  verticalAlign: 'middle',
};

const COLUMNS: readonly MessageKey[] = [
  'carrier.trips.col_day',
  'carrier.trips.col_time',
  'carrier.trips.col_driver',
  'carrier.trips.col_status',
  'carrier.trips.col_reason',
  'carrier.trips.col_area',
  'carrier.trips.col_fare',
];

/**
 * The carrier's trips (#323): `GET /carrier/trips` for the applied filters,
 * newest first, a page at a time, and the CSV of the same filters. The date
 * range starts at the last 30 days; the api itself has no default and no
 * floor. State is written only in promise callbacks, as in `CarrierHome`, so
 * loading is derived: no result for the current query yet.
 */
export function CarrierTrips() {
  const router = useRouter();
  const [draft, setDraft] = useState<TripFilter>(() => ({
    ...defaultRange(new Date()),
    driverId: '',
  }));
  const [query, setQuery] = useState<Query>(() => ({
    filter: draft,
    before: null,
    nonce: 0,
  }));
  const [invalid, setInvalid] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [drivers, setDrivers] = useState<CarrierDriver[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const table = useRef<HTMLTableElement>(null);

  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);

  // A failed load leaves only «Visi šoferi»; the list reports its own errors.
  useEffect(() => {
    let live = true;
    adminFetch('/carrier/drivers', driverListSchema).then(
      (list) => {
        if (live) setDrivers(list);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    const qs = tripQuery(
      query.filter,
      query.before === null ? {} : { before: query.before },
    );
    // A next page keeps what is shown for the same filters; a new filter starts over.
    const kept = (prev: Loaded | null) =>
      query.before !== null && prev?.query.filter === query.filter
        ? prev.trips
        : [];
    adminFetch(`/carrier/trips?${qs}`, carrierTripPageSchema).then(
      (page) => {
        if (!live) return;
        setLoaded((prev) => ({
          query,
          trips: [...kept(prev), ...page.trips],
          nextBefore: page.nextBefore,
          error: null,
        }));
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof AdminAuthExpiredError) {
          signOut();
          return;
        }
        const offline =
          error instanceof AdminApiError && error.code === 'offline';
        setLoaded((prev) => ({
          query,
          trips: kept(prev),
          nextBefore: null,
          error: offline ? 'admin.error.offline' : 'carrier.trips.load_failed',
        }));
      },
    );
    return () => {
      live = false;
    };
  }, [query, signOut]);

  const apply = (event: React.FormEvent) => {
    event.preventDefault();
    if (draft.from !== '' && draft.to !== '' && draft.from > draft.to) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setQuery({ filter: { ...draft }, before: null, nonce: 0 });
  };

  const pending = loaded?.query !== query;
  // The last answer for these filters; it stays on screen while the next loads.
  const shown = loaded?.query.filter === query.filter ? loaded : null;
  const trips = shown?.trips ?? [];
  // The one more/retry button, there while something is left to load.
  const buttonShown =
    shown !== null && (shown.error !== null || shown.nextBefore !== null);

  // When that button leaves, it takes the focus with it. Focus goes to the
  // table, or the heading when there is none, without scrolling away from the
  // new rows.
  useEffect(() => {
    const byButton = query.before !== null || query.nonce > 0;
    if (pending || buttonShown || !byButton) return;
    if (document.activeElement !== document.body) return;
    (table.current ?? heading.current)?.focus({ preventScroll: true });
  }, [pending, buttonShown, query]);

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <h1
        id="carrier-trips-title"
        ref={heading}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
      >
        {t('carrier.trips.title')}
      </h1>

      <form
        onSubmit={apply}
        noValidate
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'var(--spacing-md)',
          alignItems: 'end',
        }}
      >
        <label htmlFor="carrier-trips-from" style={fieldStyle}>
          {t('carrier.trips.from')}
          <input
            id="carrier-trips-from"
            type="date"
            value={draft.from}
            aria-invalid={invalid}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            style={inputStyle}
          />
        </label>
        <label htmlFor="carrier-trips-to" style={fieldStyle}>
          {t('carrier.trips.to')}
          <input
            id="carrier-trips-to"
            type="date"
            value={draft.to}
            aria-invalid={invalid}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            style={inputStyle}
          />
        </label>
        <label htmlFor="carrier-trips-driver" style={fieldStyle}>
          {t('carrier.trips.driver')}
          <select
            id="carrier-trips-driver"
            value={draft.driverId}
            onChange={(e) => setDraft({ ...draft, driverId: e.target.value })}
            style={inputStyle}
          >
            <option value="">{t('carrier.trips.all_drivers')}</option>
            {drivers.map((d) => (
              <option key={d.userId} value={d.userId}>
                {`${d.displayName ?? t('carrier.drivers.no_name')} (${d.phone})`}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" style={buttonStyle}>
          {t('carrier.trips.apply')}
        </button>
      </form>

      {invalid && (
        <p role="alert" style={alertStyle}>
          {t('carrier.trips.invalid_range')}
        </p>
      )}

      <ExportTripsButton filter={query.filter} onSignOut={signOut} />

      {trips.length > 0 && (
        // Named by the heading above, not a caption that would repeat it.
        <table
          ref={table}
          tabIndex={-1}
          aria-labelledby="carrier-trips-title"
          style={{ borderCollapse: 'collapse', width: '100%' }}
        >
          <thead>
            <tr>
              {COLUMNS.map((key) => (
                <th key={key} scope="col" style={cellStyle}>
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {trips.map((trip) => (
              <tr key={trip.id}>
                <td style={cellStyle}>{trip.day}</td>
                <td style={cellStyle}>{trip.time}</td>
                <td style={cellStyle}>
                  {trip.driverName ?? t('carrier.drivers.no_name')}
                </td>
                <td style={cellStyle}>
                  {t(TRIP_STATUS_LABEL_KEYS[trip.status])}
                </td>
                <td style={cellStyle}>
                  {trip.reasonCode === null
                    ? '—'
                    : t(REASON_LABEL_KEYS[trip.reasonCode])}
                </td>
                <td style={cellStyle}>{trip.pickupArea ?? '—'}</td>
                <td style={cellStyle}>{formatEur(trip.fareCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {pending && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      {!pending && shown?.error === null && trips.length === 0 && (
        <p style={statusStyle}>{t('carrier.trips.empty')}</p>
      )}

      {buttonShown && (
        <div
          style={{
            display: 'flex',
            gap: 'var(--spacing-md)',
            alignItems: 'center',
          }}
        >
          {!pending && shown.error !== null && (
            <p role="alert" style={alertStyle}>
              {t(shown.error)}
            </p>
          )}
          {/* One button for both, mounted through its own load, so it keeps the
              focus. Busy, not `disabled`: a disabled button loses it. */}
          <button
            type="button"
            aria-busy={pending}
            onClick={() => {
              if (pending) return;
              setQuery(
                shown.error !== null
                  ? { ...query, nonce: query.nonce + 1 }
                  : { ...query, before: shown.nextBefore, nonce: 0 },
              );
            }}
            style={buttonStyle}
          >
            {t(
              shown.error !== null
                ? 'admin.action.retry'
                : 'carrier.trips.more',
            )}
          </button>
        </div>
      )}
    </section>
  );
}
