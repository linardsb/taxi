import { formatMessage } from '@taxi/shared';
import type { Metadata } from 'next';
import { CarrierLicences } from '@/features/carrier';

export const metadata: Metadata = {
  title: formatMessage('lv', 'carrier.licences.title'),
};

export default function CarrierLicencesPage() {
  return <CarrierLicences />;
}
