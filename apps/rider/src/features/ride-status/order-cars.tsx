import {
  colors,
  fontSize,
  spacing,
  type MessageKey,
  type OrderProgress,
  type OrderStatus,
} from '@taxi/shared';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, useAnnounceChange } from '@/components';
import { useT } from '@/features/i18n';
import { statusText } from './status-copy';
import type { OrderLeg } from './use-ride-status';

const ORDER_LINE: Record<OrderStatus, MessageKey> = {
  pending: 'rider.order.pending',
  active: 'rider.order.active',
  completed: 'rider.order.completed',
  cancelled: 'rider.order.cancelled',
};

/**
 * The cars of one order (#22): where the order stands, how many cars are
 * missing, and one row per car. Pressing a row shows that car on the screen
 * below. `progress` is `orderProgressFor`'s answer; nothing here decides it.
 *
 * WHO SPEAKS. The shown car is spoken by the screen's status line, so its row
 * is silent. Any other car's row speaks when its words change, unless the car
 * was cancelled: then the missing-car banner speaks, with the count. The order
 * line is shown and never spoken, because it only sums up what the others said.
 *
 * With a sheet open the rows and the order line render nothing but stay
 * mounted, so their changes are still spoken and closing the sheet repeats
 * nothing. The banner stays, without its action.
 */
export function OrderCars({
  legs,
  progress,
  shownRideId,
  sheetOpen,
  announce,
  onShow,
  onBookAnother,
}: {
  legs: OrderLeg[];
  progress: OrderProgress;
  shownRideId: string | null;
  sheetOpen: boolean;
  /** Whether the screen is in front; behind another one it is silent. */
  announce: boolean;
  onShow: (rideId: string) => void;
  onBookAnother: () => void;
}) {
  const t = useT();
  // Once the order is over the screen's own «book again» is the one way on.
  const over =
    progress.status === 'completed' || progress.status === 'cancelled';
  return (
    <>
      {sheetOpen ? null : (
        <Text style={styles.line} testID="order-line">
          {t(ORDER_LINE[progress.status], { count: String(legs.length) })}
        </Text>
      )}
      {progress.missingCars > 0 ? (
        <Banner
          tone="warning"
          text={t('rider.order.missing', {
            count: String(progress.missingCars),
          })}
          announce={announce}
          action={
            over || sheetOpen
              ? undefined
              : { label: t('rider.order.book_another'), onPress: onBookAnother }
          }
          testID="cars-missing"
        />
      ) : null}
      <View style={styles.rows}>
        {legs.map((leg, i) => (
          <CarRow
            key={leg.rideId}
            leg={leg}
            number={i + 1}
            shown={leg.rideId === shownRideId}
            hidden={sheetOpen}
            announce={announce}
            onPress={() => onShow(leg.rideId)}
          />
        ))}
      </View>
    </>
  );
}

function CarRow({
  leg,
  number,
  shown,
  hidden,
  announce,
  onPress,
}: {
  leg: OrderLeg;
  number: number;
  shown: boolean;
  hidden: boolean;
  announce: boolean;
  onPress: () => void;
}) {
  const t = useT();
  const text = t('rider.order.car', {
    number: String(number),
    // The minute's "still searching" wording is the status line's: five rows
    // would say it at once.
    status: statusText(t, { ...leg, stillSearching: false }),
  });
  useAnnounceChange(
    text,
    announce && !shown && !leg.status.startsWith('cancelled'),
  );
  if (hidden) return null;
  return (
    <Button
      label={text}
      variant={shown ? 'primary' : 'secondary'}
      accessibilityState={{ selected: shown }}
      onPress={onPress}
      testID={`order-car-${number}`}
    />
  );
}

const styles = StyleSheet.create({
  line: { fontSize: fontSize.md, color: colors.fg },
  rows: { gap: spacing.xs },
});
