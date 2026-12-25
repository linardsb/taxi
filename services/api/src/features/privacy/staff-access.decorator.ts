import { SetMetadata } from '@nestjs/common';

export const STAFF_ACCESS_KEY = 'privacy:staffAccess';

/** Whose data a read showed: from the route's params or its result, never a second query. */
export type StaffAccessSubject<T> = (
  params: Record<string, string>,
  result: T,
) => string | null;

export interface StaffAccessMetadata {
  subject: StaffAccessSubject<unknown> | null;
}

/**
 * Marks a route whose response shows personal data to staff (#320, K11):
 * `StaffAccessInterceptor` writes one `staff_access_log` row per successful
 * read. Put it only on a route that already carries a staff `@Roles` — the
 * interceptor does not check roles, `RolesGuard` does.
 */
export function StaffAccess<T = unknown>(
  subject?: StaffAccessSubject<T>,
): MethodDecorator {
  const metadata: StaffAccessMetadata = {
    subject: (subject as StaffAccessSubject<unknown> | undefined) ?? null,
  };
  return SetMetadata(STAFF_ACCESS_KEY, metadata);
}
