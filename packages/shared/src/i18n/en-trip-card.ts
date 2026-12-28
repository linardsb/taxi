import type { lvTripCard } from './lv-trip-card';

/** English trip card and rules strings (#326) — see `lv-trip-card.ts`. */
export const enTripCard = {
  'rider.trip.title': 'Trip details',
  'rider.trip.summary': 'Driver {driver}, number plate {plate}',
  'rider.trip.no_driver': 'Driver and car details are not available yet',
  'rider.trip.failed': 'The trip details could not be loaded. Trying again.',
  'rider.trip.unknown': 'not recorded',
  'rider.trip.carrier': 'Carrier',
  'rider.trip.carrier_number': 'Carrier registration number',
  'rider.trip.driver': 'Driver',
  'rider.trip.driver_number': 'Taxi driver register number',
  'rider.trip.plate': 'Number plate',
  'rider.trip.price': 'Price',
  'rider.trip.rates': 'Rates',
  'rider.trip.rates_value':
    'Base {base}, {km} per km, {minute} per minute, at least {minimum}. No extras.',
  'rider.rules.title': 'Rules and complaints',
  'rider.rules.passengers_title': 'Passengers and luggage',
  'rider.rules.luggage':
    'You may bring luggage if its size and nature allow it to be carried safely in this car.',
  'rider.rules.refusal':
    'The carrier may refuse other luggage. It may refuse or set down a passenger who breaks the carriage rules or public order.',
  'rider.rules.liability':
    'The passenger and the carrier are each liable for damage they cause, as set out in law.',
  'rider.rules.complaints_title': 'Complaints',
  'rider.rules.complaints':
    'Send complaints to {email}. Give your first name, surname, address, contact details, the date and what you are asking for. We will reply within 15 working days.',
  'rider.rules.complaints_unavailable':
    'The complaints email address has not loaded yet.',
  'rider.rules.disputes_title': 'Settling a dispute out of court',
  'rider.rules.disputes_ptac':
    'If our reply does not satisfy you, or you get none, you can turn to the Consumer Rights Protection Centre (PTAC) within one year of your complaint: www.ptac.gov.lv, +371 65452554.',
  'rider.rules.disputes_commission':
    "If PTAC's help does not settle it, the Consumer Dispute Resolution Commission can hear the dispute when the ride cost more than 20 euros: www.ptac.gov.lv/lv/pateretaju-stridu-risinasanas-komisija. You can also go to court.",
} as const satisfies Record<keyof typeof lvTripCard, string>;
