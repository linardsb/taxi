import {
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  type MessageKey,
} from '@taxi/shared';
import { useCallback, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { ApiError, useSession } from '@/features/auth';
import { errorMessageKey, useT } from '@/features/i18n';
import type { BookingDraft } from './booking-draft';

/**
 * How long to wait before retrying a 409. The first request is still running —
 * it is spending a route call and writing two tables — so this is short enough
 * to feel like the same tap and long enough to let an ordinary one finish.
 * `expected`, not measured.
 */
const RETRY_DELAY_MS = 800;

/** One automatic retry. Beyond that the rider is told, and taps again if they
 *  want to: a silent retry loop against a booking route is how you dispatch
 *  cars nobody asked for. */
const MAX_RETRIES = 1;

/** The per-booking opt-ins the rider switched on (#258, #259). */
export interface BookingOptions {
  pickupPin: boolean;
  announceArrival: boolean;
}

export interface BookedRide {
  id: string;
  orderId: string;
}

export interface BookRide {
  /** The ride to show first and its order, or null when nothing was booked. */
  book(): Promise<BookedRide | null>;
  busy: boolean;
  error: MessageKey | null;
}

/**
 * `POST /rides`, with the idempotency rule the whole feature rests on.
 *
 * THE KEY COMES FROM THE DRAFT AND IS NEVER MINTED HERE. The draft rotates it
 * when the corridor or the number of cars changes and only then, so every retry
 * of one attempt — including the 409 retry below — carries the key the first
 * try used.
 *
 * A 409 `idempotent_request_in_progress` means the FIRST request is still in
 * flight. Retrying with the SAME key resolves to the ride it created. Minting a
 * new one would book a second car, which is precisely the failure
 * `RIDE_IDEMPOTENCY_PENDING` exists to prevent.
 */
export function useBookRide(
  draft: BookingDraft,
  { pickupPin, announceArrival }: BookingOptions,
): BookRide {
  const { api } = useSession();
  const t = useT();
  const [busy, setBusy] = useState(false);
  // A failure is about the two addresses it was sent with, so it goes when
  // either changes, and one that arrives after the change never shows. It is
  // cleared, not just hidden: a saved place tapped again is the SAME object, so
  // hiding would bring the old message back and speak it again.
  const [failure, setFailure] = useState<{
    key: MessageKey;
    draft: BookingDraft;
  } | null>(null);
  if (
    failure !== null &&
    (failure.draft.pickup !== draft.pickup ||
      failure.draft.dropoff !== draft.dropoff)
  ) {
    setFailure(null);
  }

  const book = useCallback(async (): Promise<BookedRide | null> => {
    if (draft.pickup === null || draft.dropoff === null) return null;
    setBusy(true);
    setFailure(null);
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          const { ride } = await api.request('POST', '/rides', {
            body: {
              pickup: draft.pickup,
              destination: draft.dropoff,
              paymentMethod: 'card',
              vehicleCount: draft.vehicleCount,
              options: { pickupPin, announceArrival },
            },
            headers: { [IDEMPOTENCY_KEY_HEADER]: draft.idempotencyKey },
            schema: rideCreatedSchema,
          });
          AccessibilityInfo.announceForAccessibility(
            t('rider.a11y.ride_requested'),
          );
          return { id: ride.id, orderId: ride.orderId };
        } catch (e) {
          const err = e instanceof ApiError ? e : null;
          if (err?.status !== 409 || attempt >= MAX_RETRIES) {
            setFailure({ key: errorMessageKey(err?.code ?? 'generic'), draft });
            return null;
          }
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
      }
    } finally {
      setBusy(false);
    }
  }, [api, draft, pickupPin, announceArrival, t]);

  return { book, busy, error: failure?.key ?? null };
}
