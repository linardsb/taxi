import {
  platformConfigUpdateSchema,
  type PlatformConfig,
  type PlatformConfigUpdate,
} from '@taxi/shared';
import { normalizePhone } from '@/features/phone-orders';

/**
 * The settings row as the form holds it (#20): the text of every field, plus
 * the two «no guarantee» boxes, because `null` (none) and `0` are different
 * settings and must not share an empty field.
 *
 * Reading only turns text into a value. What is allowed is decided by
 * `platformConfigUpdateSchema` alone: text that is not a number becomes `NaN`,
 * which the schema refuses. A blank must too, and `Number('')` is 0, a valid
 * commission.
 */
export type ConfigDraft = Record<keyof PlatformConfigUpdate, string> & {
  noHourly: boolean;
  noWeekly: boolean;
};

/** Integer cents → `50.00`. */
export function centsToText(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

export function toDraft(config: PlatformConfig): ConfigDraft {
  const guarantee = (cents: number | null) =>
    cents === null ? '' : centsToText(cents);
  return {
    commissionPct: String(config.commissionPct),
    hourlyGuaranteeCents: guarantee(config.hourlyGuaranteeCents),
    noHourly: config.hourlyGuaranteeCents === null,
    weeklyGuaranteeCents: guarantee(config.weeklyGuaranteeCents),
    noWeekly: config.weeklyGuaranteeCents === null,
    driverDebtLimitCents: centsToText(config.driverDebtLimitCents),
    defaultDispatchMode: config.defaultDispatchMode,
    offerTimeoutSeconds: String(config.offerTimeoutSeconds),
    unclaimedAlertSeconds: String(config.unclaimedAlertSeconds),
    noDriverFoundSeconds: String(config.noDriverFoundSeconds),
    dispatchPhone: config.dispatchPhone,
  };
}

/** `12.5` or `12,5`. */
function readDecimal(text: string): number {
  const typed = text.trim();
  return /^\d+(?:[.,]\d+)?$/.test(typed)
    ? Number(typed.replace(',', '.'))
    : NaN;
}

/** Built from the two digit groups, never a decimal × 100: `0.29 * 100` is not 29. */
function readCents(text: string): number {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (match === null) return NaN;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

function readSeconds(text: string): number {
  const typed = text.trim();
  return /^\d+$/.test(typed) ? Number(typed) : NaN;
}

/** The full `PUT` body, or the schema's refusal of each field it does not take. */
export function readDraft(draft: ConfigDraft) {
  return platformConfigUpdateSchema.safeParse({
    commissionPct: readDecimal(draft.commissionPct),
    hourlyGuaranteeCents: draft.noHourly
      ? null
      : readCents(draft.hourlyGuaranteeCents),
    weeklyGuaranteeCents: draft.noWeekly
      ? null
      : readCents(draft.weeklyGuaranteeCents),
    driverDebtLimitCents: readCents(draft.driverDebtLimitCents),
    defaultDispatchMode: draft.defaultDispatchMode,
    offerTimeoutSeconds: readSeconds(draft.offerTimeoutSeconds),
    unclaimedAlertSeconds: readSeconds(draft.unclaimedAlertSeconds),
    noDriverFoundSeconds: readSeconds(draft.noDriverFoundSeconds),
    dispatchPhone: normalizePhone(draft.dispatchPhone),
  });
}
