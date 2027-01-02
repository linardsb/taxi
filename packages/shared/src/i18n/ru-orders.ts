import type { lvOrders } from './lv-orders';

/** Russian multi-car order strings (#22) — see `lv-orders.ts`. */
export const ruOrders = {
  'sms.booking_confirmed_order_phone':
    'Ваш заказ забронирован. Такси: {count}.\n{links}',
  'sms.order_cars_missing':
    'В вашем заказе не хватает машин: {count}. Остальные по-прежнему в пути.',
  'sms.order_cars_missing_rebook':
    'В вашем заказе не хватает машин: {count}. Вы можете заказать отдельно.',
  'sms.order_no_car':
    'Для вашего заказа машины не найдены. Вы можете заказать снова.',
  'console.sms_kind_car_missing': 'SMS о недостающей машине',
  'console.queue_orders': 'Заказы с несколькими машинами',
  'console.order_missing': 'Не хватает машин: {count}',
  'console.order_car': 'Машина {number}',
  'console.order_car_at': '{address}, машина {number}',
  'console.dialog_for_car': '{title} — машина {number}',
  'console.booking_created_cars': 'Заказ создан. Количество машин: {count}',
} as const satisfies Record<keyof typeof lvOrders, string>;
