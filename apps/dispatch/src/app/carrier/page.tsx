import { formatMessage } from '@taxi/shared';
import type { Metadata } from 'next';
import { CarrierHome } from '@/features/carrier';

export const metadata: Metadata = {
  title: formatMessage('lv', 'carrier.title'),
};

export default function CarrierPage() {
  return <CarrierHome />;
}
