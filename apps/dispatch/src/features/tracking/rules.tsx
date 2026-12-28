import { formatMessage, type Language, type MessageKey } from '@taxi/shared';

/**
 * The passenger and luggage rules, where to complain, and how a dispute is
 * settled out of court (#326, MK 541 p. 8): the same approved texts, in the
 * same order, as the rider app's `RulesSheet`.
 *
 * A native `<details>` rendered on the server, so it opens without JavaScript,
 * like the rest of this page's first render (#63).
 */
export function TrackingRules({
  lang,
  email,
}: Readonly<{ lang: Language; email: string }>) {
  const title = (key: MessageKey) => (
    <h2
      style={{ margin: 0, fontSize: 'var(--font-size-md)', fontWeight: 600 }}
    >
      {formatMessage(lang, key)}
    </h2>
  );
  const text = (key: MessageKey) => (
    <p style={{ margin: 0 }}>{formatMessage(lang, key, { email })}</p>
  );

  return (
    <details>
      <summary
        style={{
          boxSizing: 'border-box',
          minHeight: 44,
          padding: 'var(--spacing-sm) 0',
          cursor: 'pointer',
          fontSize: 'var(--font-size-md)',
        }}
      >
        {formatMessage(lang, 'rider.rules.title')}
      </summary>
      <div
        style={{
          display: 'grid',
          gap: 'var(--spacing-sm)',
          fontSize: 'var(--font-size-sm)',
          // The dispute commission's web address is wider than a narrow phone.
          overflowWrap: 'anywhere',
        }}
      >
        {title('rider.rules.passengers_title')}
        {text('rider.rules.luggage')}
        {text('rider.rules.refusal')}
        {text('rider.rules.liability')}
        {title('rider.rules.complaints_title')}
        {text('rider.rules.complaints')}
        {title('rider.rules.disputes_title')}
        {text('rider.rules.disputes_ptac')}
        {text('rider.rules.disputes_commission')}
      </div>
    </details>
  );
}
