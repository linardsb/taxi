/** The carrier portal's button, shared by its screens (#323): a 44px target. */
export const buttonStyle: React.CSSProperties = {
  minHeight: 44,
  padding: 'var(--spacing-sm) var(--spacing-md)',
  borderRadius: 'var(--radius-md)',
  border: '1px solid var(--color-border)',
  background: 'transparent',
  color: 'var(--color-fg)',
  fontSize: 'var(--font-size-md)',
  cursor: 'pointer',
};

/** A cell of the portal's tables. */
export const cellStyle: React.CSSProperties = {
  padding: 'var(--spacing-sm)',
  borderBottom: '1px solid var(--color-border)',
  textAlign: 'left',
  verticalAlign: 'middle',
};
