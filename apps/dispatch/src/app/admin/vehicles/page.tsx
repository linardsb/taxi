import { formatMessage } from '@taxi/shared';
import type { Metadata } from 'next';
import { PendingVehicles } from '@/features/admin-drivers';

export const metadata: Metadata = {
  title: formatMessage('lv', 'admin.vehicles.title'),
};

export default function AdminVehiclesPage() {
  return <PendingVehicles />;
}
