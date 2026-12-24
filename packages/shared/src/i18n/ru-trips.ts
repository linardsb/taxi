import type { lvTrips } from './lv-trips';

/** Russian trip history strings (#322) — see `lv-trips.ts`. */
export const ruTrips = {
  'trip_status.provided': 'Выполнен',
  'trip_status.refused': 'Отказ',
  'trip_status.released': 'Передан',
  'trip_status.cancelled': 'Отменён',
  'trip_status.offered': 'Только предложен',
  'driver.trips.title': 'Поездки (3 месяца)',
  'driver.trips.detail_title': 'Поездка',
  'driver.trips.fare_note': 'Суммы — полная стоимость поездки до комиссии.',
  'driver.trips.fare': 'Стоимость поездки: {amount}',
  'driver.trips.quoted': 'Предложенная стоимость: {amount}',
  'driver.trips.reason': 'Причина: {reason}',
  'driver.trips.area_unknown': 'Район не указан',
  'driver.trips.empty': 'За последние 3 месяца поездок нет',
  'driver.trips.loading': 'Загрузка…',
  'driver.trips.more': 'Показать ещё',
  'driver.trips.offline': 'Нет связи. Показаны последние загруженные данные.',
  'driver.error.trip_not_found': 'Поездка не найдена',
} as const satisfies Record<keyof typeof lvTrips, string>;
