import { formatMessage } from '@taxi/shared';
import type { Metadata } from 'next';
import { CarrierVehicles } from '@/features/carrier';

export const metadata: Metadata = {
  title: formatMessage('lv', 'carrier.vehicles.title'),
};

export default function CarrierVehiclesPage() {
  return <CarrierVehicles />;
}
