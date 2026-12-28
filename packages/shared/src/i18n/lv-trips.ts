/**
 * The driver's trip history (#322): the trip statuses and the two screens,
 * and the rider's ride list (#17, `rider.trips.*`), split out of `lv.ts` like
 * `lvReasons`. Spread into `lv`, so `MessageKey` covers them.
 * `TRIP_STATUS_LABEL_KEYS` in `trip-status.ts` pins one `trip_status.<status>`
 * per status; this file must not import it (it imports `MessageKey` from
 * `lv.ts`).
 */
export const lvTrips = {
  'trip_status.provided': 'Veikts',
  'trip_status.refused': 'Atteikts',
  'trip_status.released': 'Nodots tālāk',
  'trip_status.cancelled': 'Atcelts',
  'trip_status.offered': 'Tikai piedāvāts',
  'driver.trips.title': 'Braucieni (3 mēneši)',
  'driver.trips.detail_title': 'Brauciens',
  'driver.trips.fare_note': 'Summas ir pilna brauciena maksa pirms komisijas.',
  'driver.trips.fare': 'Brauciena maksa: {amount}',
  'driver.trips.quoted': 'Piedāvātā maksa: {amount}',
  'driver.trips.reason': 'Iemesls: {reason}',
  'driver.trips.area_unknown': 'Rajons nav norādīts',
  'driver.trips.empty': 'Pēdējos 3 mēnešos braucienu nav',
  'driver.trips.loading': 'Ielādē…',
  'driver.trips.more': 'Rādīt vairāk',
  'driver.trips.offline': 'Nav savienojuma. Redzami pēdējie ielādētie dati.',
  'driver.error.trip_not_found': 'Brauciens nav atrasts',
  'rider.trips.title': 'Braucienu vēsture',
  'rider.trips.count': 'Braucieni sarakstā: {count}',
  'rider.trips.empty': 'Braucienu vēl nav',
  'rider.trips.from': 'No: {address}',
  'rider.trips.to': 'Uz: {address}',
  'rider.trips.fare': 'Cena: {amount}',
  'rider.trips.cancelled_by_driver': 'Šoferis atcēla braucienu',
  'rider.trips.more': 'Rādīt vairāk',
} as const;
