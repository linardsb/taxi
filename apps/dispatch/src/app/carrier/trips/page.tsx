import { formatMessage } from '@taxi/shared';
import type { Metadata } from 'next';
import { CarrierTrips } from '@/features/carrier';

export const metadata: Metadata = {
  title: formatMessage('lv', 'carrier.trips.title'),
};

export default function CarrierTripsPage() {
  return <CarrierTrips />;
}
