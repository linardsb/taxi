/** The trips screen's filters as typed. `''` leaves a filter out. */
export interface TripFilter {
  from: string;
  to: string;
  driverId: string;
}

/**
 * The query string for `GET /carrier/trips`, `GET /admin/trips` and their exports. An empty field is
 * left out, never sent as `driverId=`, which the api refuses as no uuid.
 */
export function tripQuery(
  filter: TripFilter,
  extra: Readonly<Record<string, string>> = {},
): string {
  const params = new URLSearchParams();
  if (filter.from !== '') params.set('from', filter.from);
  if (filter.to !== '') params.set('to', filter.to);
  if (filter.driverId !== '') params.set('driverId', filter.driverId);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.toString();
}
