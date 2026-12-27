'use client';

import { carrierSchema, formatMessage, type MessageKey } from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useRef } from 'react';
import { clearSession } from '@/features/auth';
import { CarrierDrivers } from './carrier-drivers';
import { LoadFailure, useCarrierLoad } from './carrier-load';

const t = (key: MessageKey) => formatMessage('lv', key);

const textStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 'var(--font-size-md)',
};

/**
 * The carrier portal's landing page (#323): the token's own carrier from
 * `GET /carrier/me`, through `useCarrierLoad`, then its drivers (licences
 * are at `/carrier/licences`, trips at `/carrier/trips`). Sign-out is in
 * `CarrierNav`.
 */
export function CarrierHome() {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);

  // Stable, because the loads' effects depend on it.
  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);

  const {
    data: carrier,
    error,
    pending,
    reload,
  } = useCarrierLoad(
    '/carrier/me',
    carrierSchema,
    'carrier.error',
    signOut,
    heading,
  );

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      {pending && (
        <p role="status" style={textStyle}>
          {t('console.loading')}
        </p>
      )}

      <LoadFailure error={error} pending={pending} onRetry={reload} />

      {carrier !== null && (
        <>
          <h1
            ref={heading}
            tabIndex={-1}
            style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
          >
            {carrier.legalName}
          </h1>
          <CarrierDrivers onSignOut={signOut} />
        </>
      )}
    </section>
  );
}
