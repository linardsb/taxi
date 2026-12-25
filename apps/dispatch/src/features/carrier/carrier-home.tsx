'use client';

import {
  carrierSchema,
  formatMessage,
  type Carrier,
  type MessageKey,
} from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  AdminApiError,
  AdminAuthExpiredError,
  adminFetch,
} from '@/features/admin-shell';
import { clearSession } from '@/features/auth';

const t = (key: MessageKey) => formatMessage('lv', key);

type Result = { nonce: number; carrier: Carrier } | { nonce: number; error: MessageKey };

const buttonStyle: React.CSSProperties = {
  minHeight: 44,
  padding: 'var(--spacing-sm) var(--spacing-md)',
  borderRadius: 'var(--radius-md)',
  border: '1px solid var(--color-border)',
  background: 'transparent',
  color: 'var(--color-fg)',
  fontSize: 'var(--font-size-md)',
  cursor: 'pointer',
};

const textStyle: React.CSSProperties = { margin: 0, fontSize: 'var(--font-size-md)' };

/**
 * The carrier portal's landing page (#323): the token's own carrier from
 * `GET /carrier/me`, and an empty state until later pieces add drivers, cars
 * and trips. State is written only in the promise callback
 * (`react-hooks/set-state-in-effect`), so loading is derived: no result for
 * the current attempt yet.
 */
export function CarrierHome() {
  const router = useRouter();
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  const signOut = () => {
    clearSession();
    router.replace('/login');
  };

  useEffect(() => {
    let live = true;
    adminFetch('/carrier/me', carrierSchema).then(
      (carrier) => {
        if (live) setResult({ nonce, carrier });
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof AdminAuthExpiredError) {
          clearSession();
          router.replace('/login');
          return;
        }
        const offline = error instanceof AdminApiError && error.code === 'offline';
        setResult({ nonce, error: offline ? 'admin.error.offline' : 'carrier.error' });
      },
    );
    return () => {
      live = false;
    };
  }, [nonce, router]);

  const current = result?.nonce === nonce ? result : null;

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button type="button" onClick={signOut} style={buttonStyle}>
          {t('admin.nav.logout')}
        </button>
      </div>

      {current === null && (
        <p role="status" style={textStyle}>
          {t('console.loading')}
        </p>
      )}

      {current !== null && 'error' in current && (
        <div style={{ display: 'flex', gap: 'var(--spacing-md)', alignItems: 'center' }}>
          <p role="alert" style={{ ...textStyle, color: 'var(--color-danger)' }}>
            {t(current.error)}
          </p>
          <button type="button" onClick={() => setNonce((n) => n + 1)} style={buttonStyle}>
            {t('admin.action.retry')}
          </button>
        </div>
      )}

      {current !== null && 'carrier' in current && (
        <>
          <h1 style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}>
            {current.carrier.legalName}
          </h1>
          <p style={textStyle}>{t('carrier.empty')}</p>
        </>
      )}
    </section>
  );
}
