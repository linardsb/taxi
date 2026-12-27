'use client';

import {
  carrierVehicleCreateSchema,
  carrierVehicleSchema,
  formatMessage,
  normalizePlate,
  type MessageKey,
} from '@taxi/shared';
import Link from 'next/link';
import { useRef, useState } from 'react';
import {
  alertStyle,
  checkRowStyle,
  fieldStyle,
  inputStyle,
  statusStyle,
} from '@/features/admin-drivers';
import {
  AdminAuthExpiredError,
  adminErrorKey,
  adminFetch,
} from '@/features/admin-shell';
import { driverListSchema } from './carrier-drivers';
import { LoadFailure, useCarrierLoad } from './carrier-load';
import { buttonStyle } from './styles';

const t = (key: MessageKey) => formatMessage('lv', key);

const EMPTY = {
  driverId: '',
  plate: '',
  make: '',
  model: '',
  year: '',
  passengerSeats: '4',
  'licenceCard.number': '',
  'licenceCard.expiresOn': '',
  'licenceCard.documentRef': '',
};

/** A field by the path `carrierVehicleCreateSchema` reports it under. */
type Field = keyof typeof EMPTY;

const DRIVERS_STATE_ID = 'carrier-vehicle-drivers-state';

/**
 * Add vehicle (#323): a car and its licence card for one of the carrier's own
 * drivers, held as strings and checked against the shared schema before any
 * request; a refused field is marked by its border and by `aria-invalid`. A
 * refusal (`plate_taken`, `driver_not_found`, offline) keeps what was typed.
 * The driver list loads here, under a select that stays mounted: whatever
 * happens to it, the other fields stay usable.
 */
export function AddVehicleForm({
  onSaved,
  onCancel,
  onSignOut,
}: Readonly<{
  onSaved: () => void;
  onCancel: () => void;
  onSignOut: () => void;
}>) {
  const [values, setValues] = useState(EMPTY);
  const [childSeat, setChildSeat] = useState(false);
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<MessageKey | null>(null);
  const [sending, setSending] = useState(false);
  const driverSelect = useRef<HTMLSelectElement>(null);
  const drivers = useCarrierLoad(
    '/carrier/drivers',
    driverListSchema,
    'carrier.drivers.load_failed',
    onSignOut,
    driverSelect,
  );

  const set = (name: Field, value: string) =>
    setValues((v) => ({ ...v, [name]: value }));

  /** The id and the refusal marks of a field. */
  const marked = (name: Field) => ({
    id: `carrier-vehicle-${name}`,
    'aria-invalid': invalid.has(name),
    style: invalid.has(name)
      ? { ...inputStyle, border: '1px solid var(--color-danger)' }
      : inputStyle,
  });

  const input = (
    name: Exclude<Field, 'driverId'>,
    label: MessageKey,
    extra?: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <label htmlFor={`carrier-vehicle-${name}`} style={fieldStyle}>
      {t(label)}
      <input
        {...marked(name)}
        {...extra}
        value={values[name]}
        onChange={(e) => set(name, e.target.value)}
      />
    </label>
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    const parsed = carrierVehicleCreateSchema.safeParse({
      driverId: values.driverId,
      plate: normalizePlate(values.plate),
      make: values.make.trim(),
      model: values.model.trim(),
      year: Number(values.year),
      passengerSeats: Number(values.passengerSeats),
      hasChildSeat: childSeat,
      licenceCard: {
        number: values['licenceCard.number'],
        expiresOn: values['licenceCard.expiresOn'],
        documentRef: values['licenceCard.documentRef'],
      },
    });
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((i) => i.path.join('.'))));
      setError('carrier.vehicles.invalid');
      return;
    }
    setInvalid(new Set());
    setError(null);
    setSending(true);
    try {
      await adminFetch('/carrier/vehicles', carrierVehicleSchema, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      onSaved();
    } catch (e: unknown) {
      if (e instanceof AdminAuthExpiredError) {
        onSignOut();
        return;
      }
      setError(adminErrorKey(e));
      setSending(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label={t('carrier.vehicles.add')}
      aria-busy={sending}
      noValidate
      style={{ display: 'grid', gap: 'var(--spacing-md)', maxWidth: 480 }}
    >
      <label htmlFor="carrier-vehicle-driverId" style={fieldStyle}>
        {t('carrier.trips.driver')}
        <select
          {...marked('driverId')}
          ref={driverSelect}
          value={values.driverId}
          autoFocus
          aria-describedby={DRIVERS_STATE_ID}
          onChange={(e) => set('driverId', e.target.value)}
        >
          <option value="">{t('carrier.vehicles.pick_driver')}</option>
          {drivers.data?.map((d) => (
            <option key={d.userId} value={d.userId}>
              {`${d.displayName ?? t('carrier.drivers.no_name')} (${d.phone})`}
            </option>
          ))}
        </select>
      </label>

      <div id={DRIVERS_STATE_ID}>
        {drivers.pending && (
          <p role="status" style={statusStyle}>
            {t('console.loading')}
          </p>
        )}
        <LoadFailure
          error={drivers.error}
          pending={drivers.pending}
          onRetry={drivers.reload}
        />
        {drivers.data?.length === 0 && (
          <p style={statusStyle}>
            {t('carrier.vehicles.no_drivers')}{' '}
            <Link
              href="/carrier"
              style={{
                minHeight: 44,
                display: 'inline-flex',
                alignItems: 'center',
                color: 'var(--color-fg)',
              }}
            >
              {t('carrier.nav.drivers')}
            </Link>
          </p>
        )}
      </div>

      {input('plate', 'admin.vehicle.plate')}
      {input('make', 'admin.vehicle.make')}
      {input('model', 'admin.vehicle.model')}
      {input('year', 'admin.vehicle.year', { inputMode: 'numeric' })}
      {input('passengerSeats', 'admin.vehicle.seats', { inputMode: 'numeric' })}
      <label style={checkRowStyle}>
        <input
          type="checkbox"
          checked={childSeat}
          onChange={(e) => setChildSeat(e.target.checked)}
        />
        {t('admin.vehicle.child_seat')}
      </label>
      {input('licenceCard.number', 'admin.vehicle.card_number', {
        maxLength: 50,
      })}
      {input('licenceCard.expiresOn', 'admin.vehicle.card_expires', {
        type: 'date',
      })}
      {input('licenceCard.documentRef', 'admin.vehicle.card_document', {
        maxLength: 200,
      })}

      {error !== null && (
        <p role="alert" style={alertStyle}>
          {t(error)}
        </p>
      )}

      <div style={{ display: 'flex', gap: 'var(--spacing-md)' }}>
        {/* Busy, not `disabled`: a disabled button loses the keyboard focus. */}
        <button type="submit" aria-busy={sending} style={buttonStyle}>
          {t(sending ? 'carrier.drivers.saving' : 'carrier.drivers.save')}
        </button>
        {/* Closing the form would not stop the save, only hide a refusal. */}
        <button
          type="button"
          disabled={sending}
          onClick={onCancel}
          style={buttonStyle}
        >
          {t('carrier.drivers.cancel')}
        </button>
      </div>
    </form>
  );
}
