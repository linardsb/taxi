import { colors, fontSize, spacing, type MessageKey } from '@taxi/shared';
import { usePathname, useRouter } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Screen, type BannerProps } from '@/components';
import { ApprovalNotice } from '@/features/approval';
import { useSession } from '@/features/auth';
import { useT, type T } from '@/features/i18n';
import { offerBannerFor, QueuePosition, useOffers } from '@/features/offers';
import { useMe } from '@/features/onboarding';
import { earningsBody } from './earnings-body';
import { EarningsCard } from './earnings-card';
import { pillFrom, type Connection } from './presence-pill';
import type { PresenceState } from './presence-state';
import { useEarnings } from './use-earnings';
import { usePresence } from './use-presence';

const PILL_KEY: Record<Connection, MessageKey> = {
  live: 'driver.home.pill_live',
  reconnecting: 'driver.home.pill_reconnecting',
  offline: 'driver.home.pill_offline',
};

/** `HH:MM` on the device clock — the banner's «atzīmēts kā bezsaistē 14:32». */
function clockTime(iso: string | undefined): string {
  const d = iso ? new Date(iso) : new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * The online screen. One 56 px toggle, the queue position under it (#15),
 * the today card (a link to the earnings screen), a diagnostics line and at
 * most one banner per concern — each banner carries the one thing to do
 * about it. Offer banners come from the offers slice's own mapper and the
 * decision notice (#322) from the approval slice, so this file stays a
 * composer.
 *
 * It scrolls only while there is a decision notice: a 280-character reason
 * would otherwise push [Sign out] off a small screen. An approved driver's
 * toggle stays where the thumb expects it.
 */
export function HomeScreen() {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const { signOut } = useSession();
  const { me } = useMe();
  const { state, nowMs, toggle, dismissBanner, batteryPrompt } = usePresence();
  const offers = useOffers();
  const online = state.intent === 'online';
  // Read HERE, not inside `EarningsCard`: the link's accessible name needs the
  // same string the card renders, and the card's collapse hides it (F20).
  const today = useEarnings(online);
  const earnings = earningsBody(today.earnings, today.status, t);
  const pill = pillFrom(state, nowMs);
  const vehicle = me?.vehicles[0];
  const hasNotice = me !== null && me.profile.approvalStatus !== 'approved';
  const banner = bannerFor(state, t, {
    goOnline: toggle,
    openSettings: () => void Linking.openSettings(),
    addVehicle: () => router.push('/onboarding/vehicle'),
    battery: batteryPrompt,
    dismiss: dismissBanner,
  });
  const offerBanner = offerBannerFor(offers.state, t, offers.dismissBanner);

  return (
    <Screen scrollEnabled={hasNotice}>
      <View style={styles.header}>
        <Text style={styles.status} accessibilityRole="header">
          {t(
            online ? 'driver.home.status_online' : 'driver.home.status_offline',
          )}
        </Text>
        {pill ? (
          <Text style={styles.pill} testID="pill">
            {t(PILL_KEY[pill])}
          </Text>
        ) : null}
      </View>
      <ApprovalNotice />
      {banner ? <Banner {...banner} testID="banner" /> : null}
      {offerBanner ? <Banner {...offerBanner} testID="offer-banner" /> : null}
      <Button
        size="lg"
        accessibilityRole="switch"
        accessibilityState={{ checked: online }}
        label={t(online ? 'driver.home.go_offline' : 'driver.home.go_online')}
        onPress={toggle}
        loading={state.busy}
        variant={online ? 'secondary' : 'primary'}
        testID="toggle"
      />
      <QueuePosition
        queue={offers.state.queue}
        announce={pathname === '/home'}
      />
      {/*
        The label is COMPOSED, never static and never absent. `Pressable`
        defaults `accessible` to true, which collapses the subtree into a
        single node, and an explicit label then REPLACES the accumulated child
        text rather than adding to it — a static «Ieņēmumi» erased the day's
        earnings from the audio channel while leaving it on screen (F4).
        Leaning on the collapse instead left the control with NO name at all
        while the card is a spinner, which is every cold launch: a WCAG 4.1.2
        failure and a blank row in the rotor (F20). Joining the two gives a
        name in all three states — «Ieņēmumi» alone while loading, and the
        number itself once there is one.

        No `accessibilityHint`: it carried «Ieņēmumi» only because the name was
        missing, and now stutters against a label that opens with that word.
      */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[t('driver.action.earnings'), earnings]
          .filter(Boolean)
          .join('. ')}
        onPress={() => router.push('/earnings')}
        style={styles.earningsLink}
        testID="earnings-link"
      >
        <EarningsCard body={earnings} />
      </Pressable>
      {online ? (
        <Text style={styles.diagnostics} testID="diagnostics">
          {state.lastFixAt === null
            ? t('driver.home.queued', { count: state.queued })
            : `${t('driver.home.last_fix', {
                seconds: Math.max(
                  0,
                  Math.round((nowMs - state.lastFixAt) / 1000),
                ),
              })} · ${t('driver.home.queued', { count: state.queued })}`}
        </Text>
      ) : null}
      <View style={styles.footer}>
        {vehicle ? (
          <Button
            variant="secondary"
            label={t('driver.home.vehicle', { plate: vehicle.plate })}
            onPress={() =>
              router.push({
                pathname: '/onboarding/vehicle',
                params: { vehicleId: vehicle.id },
              })
            }
          />
        ) : (
          <Button
            variant="secondary"
            label={t('driver.action.add_vehicle')}
            onPress={() => router.push('/onboarding/vehicle')}
          />
        )}
        <Button
          variant="danger"
          label={t('driver.action.sign_out')}
          onPress={() => void signOut()}
        />
      </View>
    </Screen>
  );
}

function bannerFor(
  state: PresenceState,
  t: T,
  act: {
    goOnline: () => void;
    openSettings: () => void;
    addVehicle: () => void;
    battery: (open: boolean) => void;
    dismiss: () => void;
  },
): Omit<BannerProps, 'testID'> | null {
  const b = state.banner;
  if (!b) return null;
  switch (b.kind) {
    case 'marked_offline':
      return {
        tone: 'warning',
        text: t('driver.home.marked_offline', { time: clockTime(b.at) }),
        action: { label: t('driver.home.go_online'), onPress: act.goOnline },
      };
    case 'foreground_denied':
      return {
        tone: 'danger',
        text: t('driver.permission.foreground_denied'),
        action: {
          label: t('driver.action.open_settings'),
          onPress: act.openSettings,
        },
      };
    case 'background_denied':
      return {
        tone: 'warning',
        text: t('driver.permission.background_body'),
        action: {
          label: t('driver.action.open_settings'),
          onPress: act.openSettings,
        },
        secondary: { label: t('driver.action.skip'), onPress: act.dismiss },
      };
    case 'vehicle_required':
      return {
        tone: 'danger',
        text: t('driver.error.vehicle_required'),
        action: {
          label: t('driver.action.add_vehicle'),
          onPress: act.addVehicle,
        },
      };
    case 'driver_on_ride':
      return { tone: 'info', text: t('driver.error.driver_on_ride') };
    case 'driver_not_approved':
      return { tone: 'warning', text: t('driver.error.driver_not_approved') };
    case 'licence_invalid':
      return { tone: 'warning', text: t('driver.error.licence_invalid') };
    case 'battery':
      return {
        tone: 'info',
        text: t('driver.permission.battery_body'),
        action: {
          label: t('driver.action.open_settings'),
          onPress: () => act.battery(true),
        },
        secondary: {
          label: t('driver.action.skip'),
          onPress: () => act.battery(false),
        },
      };
    case 'generic':
      return {
        tone: 'danger',
        text: t('driver.error.generic'),
        action: { label: t('driver.action.retry'), onPress: act.dismiss },
      };
    default: {
      const exhaustive: never = b.kind;
      return exhaustive;
    }
  }
}

const styles = StyleSheet.create({
  header: { gap: spacing.xs },
  status: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  pill: { fontSize: fontSize.sm, color: colors.fgMuted },
  earningsLink: { minHeight: 44 },
  diagnostics: { fontSize: fontSize.sm, color: colors.fgMuted },
  footer: { marginTop: 'auto', gap: spacing.sm },
});
