/**
 * How far back a driver sees their own trips (MK 541 p. 7.4: 3 months). Three
 * calendar months are at most 92 days (`derived`: 31 + 31 + 30, e.g. July to
 * September), so the window always covers them. Counted in calendar days of
 * the business timezone, never in multiples of 24 h.
 */
export const TRIP_HISTORY_DAYS = 92;

/** Offers read per page. A page can hold fewer trips: a running one is dropped. */
export const TRIP_PAGE_SIZE = 50;
