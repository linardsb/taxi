'use client';

import { themeCssVars } from '@taxi/shared';
import { RequireRole } from '@/features/auth';

/**
 * The dispatcher route group: role gate + theme + focus-visible CSS. The
 * board page owns its own header (pill, view toggle) because that chrome is
 * board STATE — see use-board. Client layout: the gate reads localStorage.
 *
 * The client gate is UX; the API's `@Roles('dispatcher','admin')` on every
 * read this group makes is the enforcement (apps/dispatch/CLAUDE.md).
 */
export default function DispatchLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <style>{themeCssVars()}</style>
      {/* Visible focus on every interactive element — a hard launch rule.
          `textarea` was missing: the reason fields on both override dialogs
          (#19 Phase A) and the booking form's note (Phase B) are textareas, so
          three focusable controls fell back to the browser default. `select`
          joined with #316's cancel-reason picker, matching /admin's layout.
          `li`: an order's car row (#22) takes the focus when its buttons go. */}
      <style>{`
        .console a:focus-visible, .console button:focus-visible,
        .console input:focus-visible, .console textarea:focus-visible,
        .console select:focus-visible, .console li:focus-visible {
          outline: 3px solid var(--color-accent);
          outline-offset: 2px;
        }
      `}</style>
      <RequireRole roles={['dispatcher', 'admin']}>{children}</RequireRole>
    </>
  );
}
