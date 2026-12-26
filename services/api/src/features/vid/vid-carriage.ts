import type { PaymentMethodType } from '@taxi/shared';
import { z } from 'zod';

/**
 * The one place a VID `Carriage` body is built (#327, K9). Pure: the body is
 * serialized once, at completion, stored encrypted in `ride_snapshots`, and a
 * resend repeats those stored bytes; nothing re-serializes a sent ride.
 * Field rules: `docs/research/vid-eds-api-integration.md`, "Carriage fields".
 */

/** VID's zone, its own constant: lawyer question D3 may move it alone. */
export const VID_TIMEZONE = 'Europe/Riga';

/**
 * VID's `PaymentType`, from the ride's operative `payment_method` (research
 * doc; Linards, 26 Dec: a card ride is `paymentCard`). Only card is bookable
 * (`BOOKABLE_PAYMENT_METHODS`); the others have no VID value here, so a ride
 * with one is refused on `PaymentType` rather than guessed. A body once stored
 * is permanent.
 */
export const VID_PAYMENT_TYPE: Record<PaymentMethodType, 'paymentCard' | null> =
  { card: 'paymentCard', cash: null, balance: null, corporate: null };

const vidTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);

/** Key order here is the body's key order. */
const carriageSchema = z.object({
  CarriersTaxpayerCode: z.string().length(11),
  DriversPersonCode: z.string().min(11).max(12),
  NumberPlate: z.string().min(2).max(12),
  StartDateTime: vidTime,
  EndDateTime: vidTime,
  Distance: z.number().min(0).max(1e9),
  ServiceFee: z.number().min(0).max(1e9),
  Commission: z.number().min(0),
  PaymentType: z.enum(['paymentCard']),
});

export type CarriageFacts = {
  carrierRegisterNumber: string | null;
  personCode: string | null;
  plate: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  distanceMeters: number | null;
  fareCents: number;
  commissionCents: number;
  paymentMethod: PaymentMethodType;
};

export type CarriageResult =
  | {
      ok: true;
      body: string;
      paymentType: 'paymentCard';
      distanceSource: 'routed';
    }
  | { ok: false; fields: string[] };

const vidTimeFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: VID_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** `2026-12-25T12:00:00`: Riga wall time, no zone (VID's format). */
export function formatVidTime(at: Date): string {
  return vidTimeFormat.format(at).replace(' ', 'T');
}

/**
 * The body, or the names of the fields that break VID's rules. Distance is the
 * routed trip (C9 default); amounts are `cents / 100` and distance
 * `meters / 1000`, exact for integers. A refusal carries field NAMES only: a
 * zod issue's message can quote the person code.
 */
export function serializeCarriage(facts: CarriageFacts): CarriageResult {
  const parsed = carriageSchema.safeParse({
    CarriersTaxpayerCode: facts.carrierRegisterNumber,
    DriversPersonCode: facts.personCode,
    NumberPlate: facts.plate,
    StartDateTime: facts.startedAt && formatVidTime(facts.startedAt),
    EndDateTime: facts.endedAt && formatVidTime(facts.endedAt),
    Distance:
      facts.distanceMeters === null ? null : facts.distanceMeters / 1000,
    ServiceFee: facts.fareCents / 100,
    Commission: facts.commissionCents / 100,
    PaymentType: VID_PAYMENT_TYPE[facts.paymentMethod],
  });
  if (!parsed.success)
    return {
      ok: false,
      fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))],
    };
  return {
    ok: true,
    body: JSON.stringify(parsed.data),
    paymentType: parsed.data.PaymentType,
    distanceSource: 'routed',
  };
}
