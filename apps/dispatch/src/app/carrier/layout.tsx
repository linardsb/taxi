'use client';

import { themeCssVars } from '@taxi/shared';
import { RequireRole } from '@/features/auth';
import { CarrierNav } from '@/features/carrier';

/**
 * The carrier portal (#323) — carrier only, same chrome rules as /admin. The
 * nav sits inside the gate, and the one `<main>` lives here: pages render
 * into it and never add their own.
 */
export default function CarrierLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <style>{themeCssVars()}</style>
      {/* Visible focus on every interactive element, and on the headings
          focus moves to (a screen's h1, the drivers' h2). */}
      <style>{`
        .console a:focus-visible, .console button:focus-visible,
        .console input:focus-visible, .console select:focus-visible,
        .console h1:focus-visible, .console h2:focus-visible {
          outline: 3px solid var(--color-accent);
          outline-offset: 2px;
        }
      `}</style>
      <RequireRole roles={['carrier']}>
        <main
          className="console"
          style={{
            minHeight: '100dvh',
            display: 'grid',
            alignContent: 'start',
            gap: 'var(--spacing-lg)',
            padding: 'var(--spacing-lg)',
            background: 'var(--color-bg)',
            color: 'var(--color-fg)',
          }}
        >
          <CarrierNav />
          {children}
        </main>
      </RequireRole>
    </>
  );
}
