'use client';

import {
  APPROVAL_REASON_LABEL_KEYS,
  formatMessage,
  type AdminDriverDecision,
  type Language,
} from '@taxi/shared';
import { DECISION_LABEL } from './approval-labels';
import { statusStyle } from './form-styles';

const LANG: Language = 'lv';
const t = (key: Parameters<typeof formatMessage>[1]) => formatMessage(LANG, key);

const decidedAtOf = (date: Date) =>
  date.toLocaleString('lv-LV', {
    timeZone: 'Europe/Riga',
    dateStyle: 'short',
    timeStyle: 'short',
  });

/** A review request is the driver's, named or not (#322); every other entry an admin's. */
const whoOf = (d: AdminDriverDecision) =>
  d.decision === 'review_requested'
    ? t('admin.history.by_driver')
    : (d.actorName ?? t('admin.history.no_actor_name'));

/**
 * What was decided about this driver, or this car (#323), why, by whom and
 * when (#319). Read-only: the record is append-only. The api orders it, newest
 * first, so it is rendered as received and never sorted here. A second history
 * on the page needs its own `headingId`.
 */
export function DecisionHistory({
  decisions,
  title = t('admin.history.title'),
  headingId = 'decisions-heading',
}: Readonly<{
  decisions: AdminDriverDecision[];
  title?: string;
  headingId?: string;
}>) {
  return (
    <div style={{ display: 'grid', gap: 'var(--spacing-sm)' }}>
      <h3 id={headingId} style={{ margin: 0, fontSize: 'var(--font-size-md)' }}>
        {title}
      </h3>
      {decisions.length === 0 ? (
        <p style={statusStyle}>{t('admin.history.empty')}</p>
      ) : (
        <ol
          // Safari drops list semantics from an unstyled list without the role.
          role="list"
          aria-labelledby={headingId}
          style={{
            display: 'grid',
            gap: 'var(--spacing-sm)',
            margin: 0,
            padding: 0,
            listStyle: 'none',
          }}
        >
          {decisions.map((d) => (
            <li
              key={d.id}
              style={{
                display: 'grid',
                gap: 'var(--spacing-xs)',
                paddingTop: 'var(--spacing-sm)',
                borderTop: '1px solid var(--color-border)',
              }}
            >
              <strong>{t(DECISION_LABEL[d.decision])}</strong>
              <p style={statusStyle}>{t(APPROVAL_REASON_LABEL_KEYS[d.reasonCode])}</p>
              {d.reasonText !== null && (
                <p style={{ ...statusStyle, overflowWrap: 'anywhere' }}>{d.reasonText}</p>
              )}
              <p style={statusStyle}>{whoOf(d)}</p>
              <time dateTime={d.decidedAt.toISOString()} style={statusStyle}>
                {decidedAtOf(d.decidedAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
