import {
  colors,
  fontSize,
  formatEur,
  radius,
  spacing,
  type TripCard,
} from '@taxi/shared';
import { StyleSheet, Text, View } from 'react-native';
import { useT } from '@/features/i18n';

/**
 * `4821` → `4 8 2 1`, so a screen reader says four digits rather than «četri
 * tūkstoši astoņi simti…» — and a rider reads it out the same way (#258). The
 * trip card labels a plate and the register numbers with it too (#326).
 */
export function spaced(code: string): string {
  return code.split('').join(' ');
}

/** One screen-reader stop: `{label}: {value}`. `spoken` replaces a value that is a code. */
function Field({
  label,
  value,
  spoken = value,
}: {
  label: string;
  value: string;
  spoken?: string;
}) {
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${label}: ${spoken}`}
      style={styles.field}
    >
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

/**
 * Who drives the rider, for which carrier, in which car, at what price and
 * rates, from where to where (#326, K8).
 *
 * By ear it is one summary (the title's label: driver, plate, price), then one
 * stop per field. So the container is not `accessible`: that would merge every
 * field into one utterance.
 *
 * IT NEVER ANNOUNCES. The status line above is the one speaker, so loading and
 * failure are plain text here, not a `Banner`.
 */
export function TripCardView({
  card,
  failed,
}: {
  card: TripCard | null;
  failed: boolean;
}) {
  const t = useT();
  const failure = failed ? (
    <Text style={styles.value} testID="trip-card-failed">
      {t('rider.trip.failed')}
    </Text>
  ) : null;

  if (card === null) {
    return (
      failure ?? (
        <Text style={styles.value} testID="trip-card-loading">
          {t('rider.loading')}
        </Text>
      )
    );
  }

  const { assigned, rates } = card;
  const unknown = t('rider.trip.unknown');
  const code = (value: string | null) =>
    value === null ? { value: unknown } : { value, spoken: spaced(value) };
  const total = formatEur(card.totalCents);
  const summary = [
    t('rider.trip.title'),
    assigned
      ? t('rider.trip.summary', {
          driver: assigned.driverName ?? unknown,
          plate: assigned.plate === null ? unknown : spaced(assigned.plate),
        })
      : t('rider.trip.no_driver'),
    t('rider.book.quote_total', { total }),
  ].join('. ');

  return (
    <>
      {failure}
      <View style={styles.card} testID="trip-card">
        <Text style={styles.title} accessibilityLabel={summary}>
          {t('rider.trip.title')}
        </Text>
        {assigned ? (
          <>
            <Field
              label={t('rider.trip.carrier')}
              value={assigned.carrierName ?? unknown}
            />
            <Field
              label={t('rider.trip.carrier_number')}
              {...code(assigned.carrierRegisterNumber)}
            />
            <Field
              label={t('rider.trip.driver')}
              value={assigned.driverName ?? unknown}
            />
            <Field
              label={t('rider.trip.driver_number')}
              {...code(assigned.driverRegisterNumber)}
            />
            <Field label={t('rider.trip.plate')} {...code(assigned.plate)} />
          </>
        ) : (
          <Text style={styles.value}>{t('rider.trip.no_driver')}</Text>
        )}
        <Field label={t('rider.trip.price')} value={total} />
        <Field
          label={t('rider.trip.rates')}
          value={t('rider.trip.rates_value', {
            base: formatEur(rates.baseCents),
            km: formatEur(rates.perKmCents),
            minute: formatEur(rates.perMinuteCents),
            minimum: formatEur(rates.minimumFareCents),
          })}
        />
        <Field label={t('rider.book.pickup_label')} value={card.pickup} />
        <Field label={t('rider.book.dropoff_label')} value={card.destination} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  title: { fontSize: fontSize.lg, fontWeight: '700', color: colors.fg },
  field: { gap: spacing.xs },
  label: { fontSize: fontSize.sm, color: colors.fgMuted },
  value: { fontSize: fontSize.md, color: colors.fg },
});
