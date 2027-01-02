/**
 * A multi-car order's texts to a phone rider and its console strings (#22),
 * split out of `lv.ts` like `lvTrips` and spread into `lv`, so `MessageKey`
 * covers them. The app rider's order strings are `rider.order.*` and
 * `push.rider_order_*`. Working copy for Linards to check.
 */
export const lvOrders = {
  // One tracking link per car, each on its own line; billed up to
  // `SMS_ORDER_LINKS_MAX_SEGMENTS`.
  'sms.booking_confirmed_order_phone':
    'Jūsu pasūtījums ir rezervēts. Taksometri: {count}.\n{links}',
  // Which of the next three is sent is `missingCarsNotice` in the api.
  'sms.order_cars_missing':
    'Jūsu pasūtījumā trūkst auto: {count}. Pārējie auto joprojām ir ceļā.',
  'sms.order_cars_missing_rebook':
    'Jūsu pasūtījumā trūkst auto: {count}. Varat pasūtīt atsevišķi.',
  'sms.order_no_car':
    'Jūsu pasūtījumam neviens auto nav atrasts. Varat pasūtīt vēlreiz.',
  'console.sms_kind_car_missing': 'SMS par trūkstošu auto',
  'console.queue_orders': 'Pasūtījumi ar vairākiem auto',
  'console.order_missing': 'Trūkst auto: {count}',
  'console.order_car': 'Auto {number}',
  // Goes in the {address} slot of a row button's name.
  'console.order_car_at': '{address}, auto {number}',
  'console.dialog_for_car': '{title} — auto {number}',
  'console.booking_created_cars': 'Pasūtījums izveidots. Auto skaits: {count}',
} as const;
