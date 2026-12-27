import {
  formatEur,
  formatMessage,
  REASON_LABEL_KEYS,
  TRIP_STATUS_LABEL_KEYS,
  type CarrierTrip,
  type Language,
  type MessageKey,
} from '@taxi/shared';

const COLUMNS: readonly MessageKey[] = [
  'carrier.trips.col_id',
  'carrier.trips.col_day',
  'carrier.trips.col_time',
  'carrier.trips.col_driver',
  'carrier.trips.col_status_code',
  'carrier.trips.col_status',
  'carrier.trips.col_reason_code',
  'carrier.trips.col_reason',
  'carrier.trips.col_area',
  'carrier.trips.col_fare',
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
 * The carrier's trips as a CSV file (#323): comma-separated, CRLF, with a
 * UTF-8 BOM so a spreadsheet reads the Latvian letters. Each status and reason
 * gives two columns, the code and its label in `lang`. Pure.
 */
export function tripsCsv(
  trips: readonly CarrierTrip[],
  lang: Language,
): string {
  const t = (key: MessageKey) => formatMessage(lang, key);
  const rows = trips.map((trip) =>
    line([
      trip.id,
      trip.day,
      trip.time,
      trip.driverName ?? t('carrier.drivers.no_name'),
      trip.status,
      t(TRIP_STATUS_LABEL_KEYS[trip.status]),
      trip.reasonCode ?? '',
      trip.reasonCode === null ? '' : t(REASON_LABEL_KEYS[trip.reasonCode]),
      trip.pickupArea ?? '',
      formatEur(trip.fareCents),
    ]),
  );
  return `\uFEFF${line(COLUMNS.map(t))}${rows.join('')}`;
}
