import type { lvOrders } from './lv-orders';

/** English multi-car order strings (#22) — see `lv-orders.ts`. */
export const enOrders = {
  'sms.booking_confirmed_order_phone':
    'Your order is booked. Taxis: {count}.\n{links}',
  'sms.order_cars_missing':
    'Cars missing from your order: {count}. The other cars are still coming.',
  'sms.order_cars_missing_rebook':
    'Cars missing from your order: {count}. You can book separately.',
  'sms.order_no_car': 'No car was found for your order. You can book again.',
  'console.sms_kind_car_missing': 'the missing-car SMS',
  'console.queue_orders': 'Orders with several cars',
  'console.order_missing': 'Cars missing: {count}',
  'console.order_car': 'Car {number}',
  'console.order_car_at': '{address}, car {number}',
  'console.dialog_for_car': '{title} — car {number}',
  'console.booking_created_cars': 'Order created. Number of cars: {count}',
} as const satisfies Record<keyof typeof lvOrders, string>;
