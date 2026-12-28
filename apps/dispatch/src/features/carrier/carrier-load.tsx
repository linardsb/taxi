'use client';

import { formatMessage, type MessageKey } from '@taxi/shared';
import { useCallback, useEffect, useState, type RefObject } from 'react';
import type { ZodType, ZodTypeDef } from 'zod';
import { alertStyle } from '@/features/admin-drivers';
import {
  AdminApiError,
  AdminAuthExpiredError,
  adminFetch,
} from '@/features/admin-shell';
import { buttonStyle } from './styles';

const t = (key: MessageKey) => formatMessage('lv', key);

type Result<T> =
  { nonce: number; value: T } | { nonce: number; error: MessageKey };

/**
 * One GET for a screen that loads once (#323): the carrier's home, drivers,
 * vehicles, the Add vehicle form's drivers, and licences; and for the admin's
 * settings screen (#20). State is written only in the promise callback
 * (`react-hooks/set-state-in-effect`), so `pending` is derived: no result
 * for the current attempt yet. `data` is there only when the current attempt
 * succeeded; `error` is the last failure, kept while its retry runs so
 * `LoadFailure` stays mounted and its button keeps the focus. A 401/403 calls
 * `onSignOut`. When a reload succeeds and the focus was lost with what it
 * replaced, the focus goes to `heading`; focus anywhere else is left alone.
 *
 * `schema` and `onSignOut` are effect dependencies: pass a module-level
 * schema and a stable callback.
 */
export function useCarrierLoad<T>(
  path: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  failedKey: MessageKey,
  onSignOut: () => void,
  heading: RefObject<HTMLElement | null>,
) {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<Result<T> | null>(null);

  useEffect(() => {
    let live = true;
    adminFetch(path, schema).then(
      (value) => {
        if (live) setResult({ nonce, value });
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof AdminAuthExpiredError) {
          onSignOut();
          return;
        }
        const offline =
          error instanceof AdminApiError && error.code === 'offline';
        setResult({
          nonce,
          error: offline ? 'admin.error.offline' : failedKey,
        });
      },
    );
    return () => {
      live = false;
    };
  }, [nonce, path, schema, failedKey, onSignOut]);

  const pending = result?.nonce !== nonce;
  const data =
    !pending && result !== null && 'value' in result ? result.value : null;
  const error = result !== null && 'error' in result ? result.error : null;

  useEffect(() => {
    if (nonce === 0 || pending || error !== null) return;
    if (document.activeElement !== document.body) return;
    heading.current?.focus();
  }, [nonce, pending, error, heading]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  return { data, error, pending, reload };
}

/**
 * The failure and its retry. Render it in one fixed place, never inside a
 * branch that flips with `pending`: the button stays mounted through its own
 * reload, busy rather than `disabled` (a disabled button loses the focus),
 * and a press while busy does nothing.
 */
export function LoadFailure({
  error,
  pending,
  onRetry,
}: Readonly<{
  error: MessageKey | null;
  pending: boolean;
  onRetry: () => void;
}>) {
  if (error === null) return null;
  return (
    <div
      style={{
        display: 'flex',
        gap: 'var(--spacing-md)',
        alignItems: 'center',
      }}
    >
      {!pending && (
        <p role="alert" style={alertStyle}>
          {t(error)}
        </p>
      )}
      <button
        type="button"
        aria-busy={pending}
        onClick={() => {
          if (!pending) onRetry();
        }}
        style={buttonStyle}
      >
        {t('admin.action.retry')}
      </button>
    </div>
  );
}
