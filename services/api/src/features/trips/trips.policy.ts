/**
 * How far back a driver sees their own trips (MK 541 p. 7.4: 3 months). Three
 * calendar months are at most 92 days (`derived`: 31 + 31 + 30, e.g. July to
 * September), so the window always covers them. Counted in calendar days of
 * the business timezone, never in multiples of 24 h.
 */
export const TRIP_HISTORY_DAYS = 92;

/** Offers read per page. A page can hold fewer trips: a running one is dropped. */
export const TRIP_PAGE_SIZE = 50;

/** Offers read per query while building a CSV (#323, the admin's #20). */
export const TRIP_EXPORT_PAGE_SIZE = 1000;

/**
 * Most offers one CSV may read (#323). Exactly this many passes; one more and
 * the export is refused whole, never cut short. Rows READ, not trips kept: a
 * pending offer counts too, so the cap bounds what Postgres returns, not what
 * it scans (the admin's read has no index, see `filterWhere`).
 *
 * Worst case `derived`: 50,000 / 1,000 = 50 full pages plus the one that finds
 * the extra row, 51 queries; about 6 MB at ~120 bytes a carrier row
 * (`expected`). An admin row is longer: two amounts and the carrier's name.
 * Scale `derived`, assuming a 3-driver carrier at 40 offers a day each
 * (`expected`): 120 rows a day, so one file covers 50,000 / 120 ≈ 417 days.
 * The admin's file (#20) reads accepted offers only, every carrier's:
 * `derived`, assuming 20 drivers at 20 accepted rides a day each
 * (`expected`), 400 rows a day, so the web screen's 30-day default reads
 * 12,000 and one file covers 50,000 / 400 = 125 days. Over it: 422, narrow
 * the range.
 */
export const TRIP_EXPORT_MAX_ROWS = 50_000;
