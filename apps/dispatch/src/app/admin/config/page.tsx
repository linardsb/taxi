import { formatMessage } from '@taxi/shared';
import type { Metadata } from 'next';
import { ConfigScreen } from '@/features/admin-config';

export const metadata: Metadata = {
  title: formatMessage('lv', 'admin.config.title'),
};

export default function AdminConfigPage() {
  return <ConfigScreen />;
}
