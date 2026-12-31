import {
  formatDecimal,
  formatEur,
  formatMessage,
  REASON_LABEL_KEYS,
  TRIP_STATUS_LABEL_KEYS,
  type AdminTrip,
  type CarrierTrip,
  type Language,
  type MessageKey,
} from '@taxi/shared';

type Translate = (key: MessageKey) => string;

/** One column: its header, and the text of its cell for one trip. */
interface Column<T> {
  label: MessageKey;
  value: (trip: T, t: Translate) => string;
}

/** The columns both files start with: everything of a trip but the fare. */
const BASE_COLUMNS: readonly Column<Omit<CarrierTrip, 'fareCents'>>[] = [
  { label: 'carrier.trips.col_id', value: (trip) => trip.id },
  { label: 'carrier.trips.col_day', value: (trip) => trip.day },
  { label: 'carrier.trips.col_time', value: (trip) => trip.time },
  {
    label: 'carrier.trips.col_driver',
    value: (trip, t) => trip.driverName ?? t('carrier.drivers.no_name'),
  },
  { label: 'carrier.trips.col_status_code', value: (trip) => trip.status },
  {
    label: 'carrier.trips.col_status',
    value: (trip, t) => t(TRIP_STATUS_LABEL_KEYS[trip.status]),
  },
  {
    label: 'carrier.trips.col_reason_code',
    value: (trip) => trip.reasonCode ?? '',
  },
  {
    label: 'carrier.trips.col_reason',
    value: (trip, t) =>
      trip.reasonCode === null ? '' : t(REASON_LABEL_KEYS[trip.reasonCode]),
  },
  { label: 'carrier.trips.col_area', value: (trip) => trip.pickupArea ?? '' },
];

const CARRIER_COLUMNS: readonly Column<CarrierTrip>[] = [
  ...BASE_COLUMNS,
  {
    label: 'carrier.trips.col_fare',
    value: (trip) => formatEur(trip.fareCents),
  },
];

/**
 * A plain number (`12.40`, no symbol), so a spreadsheet adds the column up
 * (Linards, 31 Dec); an amount the trip has none of (not `provided`) is an
 * empty cell. The carrier's file keeps `formatEur`.
 */
const amount = (cents: number | null): string =>
  cents === null ? '' : formatDecimal(cents);

const ADMIN_COLUMNS: readonly Column<AdminTrip>[] = [
  ...BASE_COLUMNS,
  { label: 'carrier.trips.col_fare', value: (trip) => amount(trip.fareCents) },
  {
    label: 'admin.trips.col_carrier',
    value: (trip, t) => trip.carrierName ?? t('admin.trips.no_carrier'),
  },
  {
    label: 'admin.trips.col_commission',
    value: (trip) => amount(trip.commissionCents),
  },
];

/** A spreadsheet reads a cell starting with one of these as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV field. A would-be formula gets a leading `'`, so the spreadsheet
 * shows it as text; a field with a quote, comma or line break is quoted, its
 * quotes doubled (RFC 4180).
 */
function cell(value: string): string {
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const line = (fields: readonly string[]): string =>
  `${fields.map(cell).join(',')}\r\n`;

/**
 * Comma-separated, CRLF, with a UTF-8 BOM so a spreadsheet reads the Latvian
 * letters. Each status and reason gives two columns, the code and its label in
 * `lang`. Every cell goes through `cell`. Pure.
 */
function csv<T>(
  columns: readonly Column<T>[],
  trips: readonly T[],
  lang: Language,
): string {
  const t: Translate = (key) => formatMessage(lang, key);
  const header = line(columns.map((column) => t(column.label)));
  const rows = trips.map((trip) =>
    line(columns.map((column) => column.value(trip, t))),
  );
  return `\uFEFF${header}${rows.join('')}`;
}

/** The carrier's trips as a CSV file (#323). */
export const tripsCsv = (
  trips: readonly CarrierTrip[],
  lang: Language,
): string => csv(CARRIER_COLUMNS, trips, lang);

/** The admin's trips as a CSV file (#20): the carrier's columns, then carrier and commission. */
export const adminTripsCsv = (
  trips: readonly AdminTrip[],
  lang: Language,
): string => csv(ADMIN_COLUMNS, trips, lang);
