'use client';

import {
  carrierDriverSchema,
  carrierTripPageSchema,
  formatEur,
  formatMessage,
  REASON_LABEL_KEYS,
  TRIP_STATUS_LABEL_KEYS,
  type CarrierTrip,
  type MessageKey,
} from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z, type ZodType, type ZodTypeDef } from 'zod';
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
import { buttonStyle, cellStyle } from './styles';
import { tripQuery, type TripFilter } from './trip-query';

const t = (key: MessageKey) => formatMessage('lv', key);

/** A driver in the filter's drop-down, as both the carrier's and the admin's lists give one. */
export interface TripDriver {
  userId: string;
  displayName: string | null;
  phone: string;
}

/** One column of the table: its header and the text of its cell. */
export interface TripColumn<T> {
  label: MessageKey;
  cell: (trip: T) => string;
}

/** The columns every trips screen starts with: everything of a trip but the fare. */
export const BASE_TRIP_COLUMNS: readonly TripColumn<
  Omit<CarrierTrip, 'fareCents'>
>[] = [
  { label: 'carrier.trips.col_day', cell: (trip) => trip.day },
  { label: 'carrier.trips.col_time', cell: (trip) => trip.time },
  {
    label: 'carrier.trips.col_driver',
    cell: (trip) => trip.driverName ?? t('carrier.drivers.no_name'),
  },
  {
    label: 'carrier.trips.col_status',
    cell: (trip) => t(TRIP_STATUS_LABEL_KEYS[trip.status]),
  },
  {
    label: 'carrier.trips.col_reason',
    cell: (trip) =>
      trip.reasonCode === null ? '—' : t(REASON_LABEL_KEYS[trip.reasonCode]),
  },
  { label: 'carrier.trips.col_area', cell: (trip) => trip.pickupArea ?? '—' },
];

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
interface Loaded<T> {
  query: Query;
  trips: T[];
  nextBefore: string | null;
  error: MessageKey | null;
}

const driverListSchema = z.array(carrierDriverSchema);

/** Module level, so the drivers effect runs once, not on every render. */
const loadCarrierDrivers = () =>
  adminFetch('/carrier/drivers', driverListSchema);

const CARRIER_COLUMNS: readonly TripColumn<CarrierTrip>[] = [
  ...BASE_TRIP_COLUMNS,
  {
    label: 'carrier.trips.col_fare',
    cell: (trip) => formatEur(trip.fareCents),
  },
];

/** The carrier's trips (#323), on `TripsScreen`. */
export function CarrierTrips() {
  return (
    <TripsScreen
      path="/carrier/trips"
      pageSchema={carrierTripPageSchema}
      loadDrivers={loadCarrierDrivers}
      columns={CARRIER_COLUMNS}
      title="carrier.trips.title"
    />
  );
}

/**
 * A trips screen (#323; the admin's too, #20): `GET <path>` for the applied
 * filters, newest first, a page at a time, and the CSV of the same filters
 * from `<path>/export`. The date range starts at the last 30 days; the api
 * itself has no default and no floor. State is written only in promise
 * callbacks, as in `CarrierHome`, so loading is derived: no result for the
 * current query yet. `pageSchema` and `loadDrivers` must be module-level
 * constants: a new one each render re-runs an effect, and the list reloads.
 * Element ids are fixed, as only one trips screen is ever mounted.
 */
export function TripsScreen<T extends { id: string }>({
  path,
  pageSchema,
  loadDrivers,
  columns,
  title,
}: Readonly<{
  path: string;
  pageSchema: ZodType<
    { trips: T[]; nextBefore: string | null },
    ZodTypeDef,
    unknown
  >;
  loadDrivers: () => Promise<readonly TripDriver[]>;
  columns: readonly TripColumn<T>[];
  title: MessageKey;
}>) {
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
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const [drivers, setDrivers] = useState<readonly TripDriver[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const table = useRef<HTMLTableElement>(null);

  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);

  // A failed load leaves only «Visi šoferi»; the list reports its own errors.
  useEffect(() => {
    let live = true;
    loadDrivers().then(
      (list) => {
        if (live) setDrivers(list);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [loadDrivers]);

  useEffect(() => {
    let live = true;
    const qs = tripQuery(
      query.filter,
      query.before === null ? {} : { before: query.before },
    );
    // A next page keeps what is shown for the same filters; a new filter starts over.
    const kept = (prev: Loaded<T> | null) =>
      query.before !== null && prev?.query.filter === query.filter
        ? prev.trips
        : [];
    adminFetch(`${path}?${qs}`, pageSchema).then(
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
  }, [path, pageSchema, query, signOut]);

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
        {t(title)}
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

      <ExportTripsButton
        path={`${path}/export`}
        filter={query.filter}
        onSignOut={signOut}
      />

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
              {columns.map((column) => (
                <th key={column.label} scope="col" style={cellStyle}>
                  {t(column.label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {trips.map((trip) => (
              <tr key={trip.id}>
                {columns.map((column) => (
                  <td key={column.label} style={cellStyle}>
                    {column.cell(trip)}
                  </td>
                ))}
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
