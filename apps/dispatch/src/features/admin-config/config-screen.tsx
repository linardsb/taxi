'use client';

import {
  formatMessage,
  platformConfigSchema,
  type MessageKey,
} from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useRef } from 'react';
import { statusStyle } from '@/features/admin-drivers';
import { clearSession } from '@/features/auth';
import { LoadFailure, useCarrierLoad } from '@/features/carrier';
import { ConfigForm } from './config-form';

const t = (key: MessageKey) => formatMessage('lv', key);

/** `/admin/config` (#20): loads the city's settings row, then edits it in one form. */
export function ConfigScreen() {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);

  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);

  const {
    data: config,
    error,
    pending,
    reload,
  } = useCarrierLoad(
    '/admin/platform-config',
    platformConfigSchema,
    'admin.config.load_failed',
    signOut,
    heading,
  );

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <h1
        ref={heading}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
      >
        {t('admin.config.title')}
      </h1>

      {pending && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      <LoadFailure error={error} pending={pending} onRetry={reload} />

      {config !== null && <ConfigForm initial={config} onSignOut={signOut} />}
    </section>
  );
}
