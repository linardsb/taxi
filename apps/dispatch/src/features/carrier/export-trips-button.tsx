'use client';

import { formatMessage, type Language, type MessageKey } from '@taxi/shared';
import { useState } from 'react';
import { alertStyle } from '@/features/admin-drivers';
import {
  AdminAuthExpiredError,
  adminErrorKey,
  adminFetchBlob,
} from '@/features/admin-shell';
import { buttonStyle } from './styles';
import { tripQuery, type TripFilter } from './trip-query';

const LANG: Language = 'lv';
const t = (key: MessageKey) => formatMessage(LANG, key);

/**
 * [Eksportēt CSV] for the filters on screen, on both trips screens (#323, the
 * admin's #20): `path` is the screen's export route. The file is fetched with
 * the bearer token and handed to the browser as a Blob, since a plain link
 * cannot carry the token. The api refuses an over-cap export whole (422
 * `export_too_large`), so a file that arrives is complete.
 */
export function ExportTripsButton({
  path,
  filter,
  onSignOut,
}: Readonly<{ path: string; filter: TripFilter; onSignOut: () => void }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await adminFetchBlob(
        `${path}?${tripQuery(filter, { lang: LANG })}`,
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'trips.csv';
      document.body.append(link);
      link.click();
      link.remove();
      // After the click has started the download, not before.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (e) {
      if (e instanceof AdminAuthExpiredError) {
        onSignOut();
        return;
      }
      setError(adminErrorKey(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        gap: 'var(--spacing-md)',
        alignItems: 'center',
      }}
    >
      <button
        type="button"
        onClick={() => void run()}
        // Not `disabled`: a disabled button loses the keyboard focus.
        aria-busy={busy}
        style={buttonStyle}
      >
        {t(busy ? 'carrier.trips.exporting' : 'carrier.trips.export')}
      </button>
      {error !== null && (
        <p role="alert" style={alertStyle}>
          {t(error)}
        </p>
      )}
    </div>
  );
}
