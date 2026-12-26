import type { BookingChannel } from '@taxi/shared';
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
 * Two of VID's 11 values. `phone` riders pay on the Checkout page (K5); the
 * mapping is the plan's default (#327 Q1), and a body once stored is permanent.
 */
export const VID_PAYMENT_TYPE: Record<
  BookingChannel,
  'mobileApplication' | 'providersWebsite'
> = { app: 'mobileApplication', phone: 'providersWebsite' };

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
  PaymentType: z.enum(['mobileApplication', 'providersWebsite']),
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
  bookingChannel: BookingChannel;
};

export type CarriageResult =
  | {
      ok: true;
      body: string;
      paymentType: (typeof VID_PAYMENT_TYPE)[BookingChannel];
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
  const paymentType = VID_PAYMENT_TYPE[facts.bookingChannel];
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
    PaymentType: paymentType,
  });
  if (!parsed.success)
    return {
      ok: false,
      fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))],
    };
  return {
    ok: true,
    body: JSON.stringify(parsed.data),
    paymentType,
    distanceSource: 'routed',
  };
}
