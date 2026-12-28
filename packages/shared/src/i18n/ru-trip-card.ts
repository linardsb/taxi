import type { lvTripCard } from './lv-trip-card';

/** Russian trip card and rules strings (#326) — see `lv-trip-card.ts`. */
export const ruTripCard = {
  'rider.trip.title': 'Данные поездки',
  'rider.trip.summary': 'Водитель {driver}, номер машины {plate}',
  'rider.trip.no_driver': 'Данные водителя и машины пока недоступны',
  'rider.trip.failed': 'Не удалось загрузить данные поездки. Пробуем ещё раз.',
  'rider.trip.unknown': 'не указано',
  'rider.trip.carrier': 'Перевозчик',
  'rider.trip.carrier_number': 'Регистрационный номер перевозчика',
  'rider.trip.driver': 'Водитель',
  'rider.trip.driver_number': 'Номер в реестре водителей такси',
  'rider.trip.plate': 'Номер машины',
  'rider.trip.price': 'Цена',
  'rider.trip.rates': 'Тариф',
  'rider.trip.rates_value':
    'Базовый тариф {base}, {km} за км, {minute} за минуту, не менее {minimum}. Без доплат.',
  'rider.rules.title': 'Правила и жалобы',
  'rider.rules.passengers_title': 'Пассажиры и багаж',
  'rider.rules.luggage':
    'Вы можете взять багаж, если его размеры и свойства позволяют безопасно перевезти его в этой машине.',
  'rider.rules.refusal':
    'Перевозчик может отказаться везти другой багаж. Он может не взять или высадить пассажира, который нарушает правила перевозки или общественный порядок.',
  'rider.rules.liability':
    'Пассажир и перевозчик отвечают за причинённый ущерб в порядке, установленном законом.',
  'rider.rules.complaints_title': 'Жалобы',
  'rider.rules.complaints':
    'Жалобу отправьте на {email}. Укажите имя, фамилию, адрес, контактные данные, дату и требование. Мы ответим в течение 15 рабочих дней.',
  'rider.rules.complaints_unavailable':
    'Адрес электронной почты для жалоб ещё не загружен.',
  'rider.rules.disputes_title': 'Внесудебное решение споров',
  'rider.rules.disputes_ptac':
    'Если наш ответ вас не устроит или вы его не получите, в течение года после жалобы можно обратиться в Центр защиты прав потребителей (PTAC): www.ptac.gov.lv, +371 65452554.',
  'rider.rules.disputes_commission':
    'Если помощь PTAC не дала результата, спор может рассмотреть Комиссия по решению потребительских споров, если поездка стоила более 20 евро: www.ptac.gov.lv/lv/pateretaju-stridu-risinasanas-komisija. Можно обратиться и в суд.',
} as const satisfies Record<keyof typeof lvTripCard, string>;
