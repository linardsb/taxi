'use client';

import {
  adminVehicleUpdateSchema,
  formatMessage,
  normalizePlate,
  RIDE_CATEGORIES,
  type AdminVehicle,
  type AdminVehicleUpdate,
  type ApprovalDecisionBody,
  type Carrier,
  type Language,
  type LicenceEntry,
  type MessageKey,
  type RideCategory,
} from '@taxi/shared';
import { useRef, useState } from 'react';
import { DialogShell, dialogButtonStyle } from '@/features/override';
import { CATEGORY_LABEL } from './approval-labels';
import {
  alertStyle,
  checkRowStyle,
  fieldStyle,
  fieldsetStyle,
  inputStyle,
  statusStyle,
} from './form-styles';
import type { Outcome } from './use-drivers';
import { VehicleApproval } from './vehicle-approval';

const LANG: Language = 'lv';
const t = (key: Parameters<typeof formatMessage>[1]) => formatMessage(LANG, key);

const CARD_FIELDS = ['number', 'expiresOn', 'documentRef'] as const satisfies ReadonlyArray<
  keyof LicenceEntry
>;

/**
 * One car: its fields, then its approval (#323). `category`, the carrier link
 * and the licence card are the admin's to change, and this is the only form
 * that changes them; a carrier enters the last two when it adds a car.
 * Fields are held as strings and validated against the shared admin schema on
 * save, so the form cannot accept what the api would refuse. A save sends only
 * the fields the admin changed: the editor is filled once, so a full body would
 * write back a plate the driver has since changed in the app.
 *
 * The licence card is one entry, sent whole when any part of it changed and
 * only then: the api stamps whatever card it is sent as checked by an admin,
 * so re-sending a carrier's card would let an undecided car take rides. A
 * part-filled card is refused with its own message, its empty fields marked.
 * It goes with the plate the form was filled or last saved with, so the api
 * can refuse it when the driver has changed the plate since.
 */
export function VehicleEditor({
  vehicle,
  carriers,
  busy,
  onSave,
  onDecide,
  onDelete,
}: Readonly<{
  vehicle: AdminVehicle;
  carriers: Carrier[];
  busy: boolean;
  onSave: (patch: AdminVehicleUpdate) => Promise<Outcome>;
  onDecide: (body: ApprovalDecisionBody) => Promise<Outcome>;
  onDelete: () => Promise<Outcome>;
}>) {
  const [plate, setPlate] = useState(vehicle.plate);
  const [make, setMake] = useState(vehicle.make);
  const [model, setModel] = useState(vehicle.model);
  const [year, setYear] = useState(String(vehicle.year));
  const [category, setCategory] = useState<RideCategory>(vehicle.category);
  const [seats, setSeats] = useState(String(vehicle.passengerSeats));
  const [childSeat, setChildSeat] = useState(vehicle.hasChildSeat);
  /** `''` is no carrier. */
  const [carrierId, setCarrierId] = useState(vehicle.carrierId ?? '');
  const [cardNumber, setCardNumber] = useState(vehicle.licenceCard?.number ?? '');
  const [cardExpiresOn, setCardExpiresOn] = useState(vehicle.licenceCard?.expiresOn ?? '');
  const [cardDocument, setCardDocument] = useState(vehicle.licenceCard?.documentRef ?? '');
  /** The card fields the last save found empty beside a filled one. */
  const [missingCard, setMissingCard] = useState<ReadonlyArray<keyof LicenceEntry>>([]);
  /** `saved`, or everything that stopped the last save or delete. */
  const [feedback, setFeedback] = useState<'saved' | readonly MessageKey[]>([]);
  const [confirming, setConfirming] = useState(false);
  // The form as filled, then as last saved: what "changed" is measured against.
  // Not the `vehicle` prop, which a reload can move under an unchanged field.
  const form = {
    plate,
    make,
    model,
    year,
    category,
    seats,
    childSeat,
    carrierId,
    cardNumber,
    cardExpiresOn,
    cardDocument,
  };
  const saved = useRef(form);

  const idOf = (field: string) => `vehicle-${vehicle.id}-${field}`;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    // The Save button stays enabled in flight, so it keeps the keyboard focus.
    if (busy) return;
    const was = saved.current;
    const cardChanged =
      cardNumber !== was.cardNumber ||
      cardExpiresOn !== was.cardExpiresOn ||
      cardDocument !== was.cardDocument;
    const card = {
      number: cardNumber,
      expiresOn: cardExpiresOn,
      documentRef: cardDocument,
      // Not the `vehicle` prop's: a reload can move that under an old card.
      expectedPlate: was.plate,
    };
    const empty = CARD_FIELDS.filter((f) => card[f].trim() === '');
    // All three empty clears the card; the schema refuses a part-filled one.
    const licenceCard = empty.length === CARD_FIELDS.length ? null : card;
    const missing = cardChanged && licenceCard !== null ? empty : [];
    setMissingCard(missing);
    const patch = {
      ...(plate !== was.plate ? { plate: normalizePlate(plate) } : {}),
      ...(make !== was.make ? { make: make.trim() } : {}),
      ...(model !== was.model ? { model: model.trim() } : {}),
      ...(year !== was.year ? { year: Number(year) } : {}),
      ...(category !== was.category ? { category } : {}),
      ...(seats !== was.seats ? { passengerSeats: Number(seats) } : {}),
      ...(childSeat !== was.childSeat ? { hasChildSeat: childSeat } : {}),
      ...(carrierId !== was.carrierId ? { carrierId: carrierId || null } : {}),
      ...(cardChanged ? { licenceCard } : {}),
    };
    // Nothing changed: nothing to send (the schema refuses an empty patch).
    if (Object.keys(patch).length === 0) {
      setFeedback('saved');
      return;
    }
    const parsed = adminVehicleUpdateSchema.safeParse(patch);
    if (!parsed.success) {
      const otherInvalid = parsed.error.issues.some(
        ({ path: [field, part] }) =>
          field !== 'licenceCard' || !missing.some((f) => f === part),
      );
      setFeedback([
        ...(missing.length > 0 ? (['admin.vehicle.card_incomplete'] as const) : []),
        ...(otherInvalid ? (['admin.error.invalid_input'] as const) : []),
      ]);
      return;
    }
    const outcome = await onSave(parsed.data);
    if (outcome.ok) {
      // The field shows the plate as stored, and is measured against that. A
      // save that sent no plate leaves the field alone: the inputs stay
      // editable in flight, and the admin may be retyping it (#312 L5).
      if (parsed.data.plate !== undefined) setPlate(parsed.data.plate);
      saved.current = { ...form, plate: parsed.data.plate ?? plate };
    }
    setFeedback(outcome.ok ? 'saved' : [outcome.key]);
  }

  async function confirmDelete() {
    const outcome = await onDelete();
    // On success this editor unmounts with the refetch; on failure the
    // dialog closes and the reason shows beside the car it concerns.
    setConfirming(false);
    if (!outcome.ok) setFeedback([outcome.key]);
  }

  const text = (
    field: string,
    label: Parameters<typeof t>[0],
    value: string,
    set: (v: string) => void,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <label htmlFor={idOf(field)} style={fieldStyle}>
      {t(label)}
      <input
        id={idOf(field)}
        value={value}
        onChange={(e) => set(e.target.value)}
        style={inputStyle}
        {...extra}
      />
    </label>
  );

  const markIfMissing = (
    field: keyof LicenceEntry,
  ): React.InputHTMLAttributes<HTMLInputElement> =>
    missingCard.includes(field)
      ? {
          'aria-invalid': true,
          style: { ...inputStyle, border: '1px solid var(--color-danger)' },
        }
      : {};

  return (
    <form onSubmit={save} style={fieldsetStyle} aria-label={vehicle.plate}>
      <div
        style={{
          display: 'grid',
          gap: 'var(--spacing-sm)',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
        }}
      >
        {text('plate', 'admin.vehicle.plate', plate, setPlate, { required: true })}
        {text('make', 'admin.vehicle.make', make, setMake, { required: true })}
        {text('model', 'admin.vehicle.model', model, setModel, { required: true })}
        {text('year', 'admin.vehicle.year', year, setYear, { inputMode: 'numeric' })}
        <label htmlFor={idOf('category')} style={fieldStyle}>
          {t('admin.vehicle.category')}
          <select
            id={idOf('category')}
            value={category}
            onChange={(e) => setCategory(e.target.value as RideCategory)}
            style={inputStyle}
          >
            {RIDE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(CATEGORY_LABEL[c])}
              </option>
            ))}
          </select>
        </label>
        {text('seats', 'admin.vehicle.seats', seats, setSeats, { inputMode: 'numeric' })}
        <label htmlFor={idOf('carrier')} style={fieldStyle}>
          {t('admin.vehicle.carrier')}
          <select
            id={idOf('carrier')}
            value={carrierId}
            onChange={(e) => setCarrierId(e.target.value)}
            style={inputStyle}
          >
            <option value="">{t('admin.vehicle.no_carrier')}</option>
            {carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName} ({c.registerNumber})
              </option>
            ))}
          </select>
        </label>
        {text(
          'card-number',
          'admin.vehicle.card_number',
          cardNumber,
          setCardNumber,
          markIfMissing('number'),
        )}
        {text('card-expires', 'admin.vehicle.card_expires', cardExpiresOn, setCardExpiresOn, {
          type: 'date',
          ...markIfMissing('expiresOn'),
        })}
        {text(
          'card-document',
          'admin.vehicle.card_document',
          cardDocument,
          setCardDocument,
          markIfMissing('documentRef'),
        )}
      </div>
      <label style={checkRowStyle}>
        <input
          type="checkbox"
          checked={childSeat}
          onChange={(e) => setChildSeat(e.target.checked)}
        />
        {t('admin.vehicle.child_seat')}
      </label>

      <p role="status" style={statusStyle}>
        {feedback === 'saved' ? t('admin.saved') : ''}
      </p>
      {feedback !== 'saved' && feedback.length > 0 && (
        <div role="alert">
          {feedback.map((key) => (
            <p key={key} style={alertStyle}>
              {t(key)}
            </p>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 'var(--spacing-sm)', flexWrap: 'wrap' }}>
        <button type="submit" aria-busy={busy} style={dialogButtonStyle('primary')}>
          {t('admin.action.save')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirming(true)}
          style={dialogButtonStyle('danger')}
        >
          {t('admin.vehicle.delete')}
        </button>
      </div>

      <VehicleApproval vehicle={vehicle} busy={busy} onDecide={onDecide} />

      {confirming && (
        <DialogShell
          title={formatMessage(LANG, 'admin.vehicle.delete_confirm', {
            plate: vehicle.plate,
          })}
          onClose={() => setConfirming(false)}
        >
          <div style={{ display: 'flex', gap: 'var(--spacing-sm)', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              style={dialogButtonStyle('secondary')}
            >
              {t('admin.vehicle.delete_cancel')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirmDelete()}
              style={dialogButtonStyle('danger')}
            >
              {t('admin.vehicle.delete')}
            </button>
          </div>
        </DialogShell>
      )}
    </form>
  );
}
