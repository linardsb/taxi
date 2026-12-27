import { z } from 'zod';
import {
  APPROVAL_REASON_CODES,
  isApprovalReasonFor,
  STATUS_DECISIONS,
  type ApprovalReasonCode,
} from '../approval';
import {
  CANCEL_REASON_CODES,
  DECLINE_REASONS,
  reasonNeedsText,
  type RideReasonCode,
} from '../reasons';

/** Matches `rideStatusEventSchema.reason`: a cancel's text also travels on the `ride:status` wire. */
export const REASON_TEXT_MAX_CHARS = 280;

/**
 * Free text beside a reason code (D4): trimmed, capped, `''` → null.
 * It lands in an undeletable `ride_events` row, so it is never logged.
 */
const reasonText = z
  .string()
  .trim()
  .max(REASON_TEXT_MAX_CHARS)
  .nullable()
  .default(null)
  .transform((v) => (v === '' ? null : v));

/** A `*_other` code needs text (D2). */
const needsText = (b: {
  reasonCode: RideReasonCode | ApprovalReasonCode | null;
  reasonText: string | null;
}): boolean =>
  !(b.reasonCode && reasonNeedsText(b.reasonCode)) || b.reasonText !== null;

/**
 * A bodiless POST with no content-type reaches the pipe as `undefined`, not
 * `{}` (#316 spike S8: express 5 / body-parser 2). For a cancel that is an
 * empty body, so the api answers its policy's 422 `cancel_reason_required`
 * (#326), not a bare zod 400. The code stays nullable because the system
 * sends none.
 */
const bodyOrEmpty = (v: unknown): unknown => v ?? {};

/**
 * The `POST /rides/:rideId/cancel` body (#11, reshaped by #316). The ACTOR is
 * deliberately absent: it comes from the JWT role, the same rule that keeps
 * `riderId` off `rideRequestBodySchema` and `dispatcherId` off the
 * force-assign body. Which codes an actor may send, and whether one is
 * required, is the api's call (every actor but the system must send one).
 */
export const rideCancelSchema = z.preprocess(
  bodyOrEmpty,
  z
    .object({
      reasonCode: z.enum(CANCEL_REASON_CODES).nullable().default(null),
      reasonText,
    })
    .refine(needsText, {
      path: ['reasonText'],
      message: 'reason_text_required',
    }),
);
export type RideCancel = z.infer<typeof rideCancelSchema>;

/**
 * The `POST /dispatch/offers/:offerId/decline` body. The reason is required
 * (MK 541 p. 7.3, #322), so no `bodyOrEmpty`: a decline without one is a 400.
 */
export const offerDeclineSchema = z
  .object({ reasonCode: z.enum(DECLINE_REASONS), reasonText })
  .refine(needsText, {
    path: ['reasonText'],
    message: 'reason_text_required',
  });
export type OfferDecline = z.infer<typeof offerDeclineSchema>;

/**
 * The `PUT /admin/carriers/:id/approval`, `PUT /admin/drivers/:id/approval`
 * and `PUT /admin/vehicles/:id/approval` body (#319, #323, K3). Required, so no
 * `bodyOrEmpty`. The deciding user is absent: it comes from the token. Only
 * the four status-moving decisions; `review_requested` is not an admin's.
 * A code that belongs to another decision is a 400.
 */
export const approvalDecisionBodySchema = z
  .object({
    decision: z.enum(STATUS_DECISIONS),
    reasonCode: z.enum(APPROVAL_REASON_CODES),
    reasonText,
  })
  .refine((b) => isApprovalReasonFor(b.decision, b.reasonCode), {
    path: ['reasonCode'],
    message: 'reason_code_not_allowed',
  })
  .refine(needsText, {
    path: ['reasonText'],
    message: 'reason_text_required',
  });
export type ApprovalDecisionBody = z.infer<typeof approvalDecisionBodySchema>;
