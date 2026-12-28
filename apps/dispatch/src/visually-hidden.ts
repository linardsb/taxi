import type { CSSProperties } from 'react';

/**
 * Off-screen but IN the accessibility tree — the clip-rect idiom, not
 * `display: none` (which removes it from the tree) and not `visibility:
 * hidden` (same).
 */
export const visuallyHidden: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};
