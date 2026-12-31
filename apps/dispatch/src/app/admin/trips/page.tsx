import { formatMessage } from '@taxi/shared';
import type { Metadata } from 'next';
import { AdminTrips } from '@/features/admin-trips';

export const metadata: Metadata = {
  title: formatMessage('lv', 'admin.nav.trips'),
};

export default function AdminTripsPage() {
  return <AdminTrips />;
}
