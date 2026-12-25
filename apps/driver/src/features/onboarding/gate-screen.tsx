import { colors } from '@taxi/shared';
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Banner, Screen } from '@/components';
import { useActiveRide } from '@/features/active-ride';
import { useSession } from '@/features/auth';
import { useT } from '@/features/i18n';
import { nextRoute } from './onboarding-state';
import { useMe } from './use-me';

/**
 * The router gate: session → me → login | onboarding | active ride | home.
 * A cold start mid-ride (#15) opens the ride in the provider BEFORE the
 * redirect, so `/active-ride` mounts with a fetch already in flight.
 * It acts only on a `me` read since it mounted: a warm entry (a push tap
 * with no ride held) re-reads first, or a ride ended and dismissed since the
 * last read would be opened and announced again (#371).
 */
export function GateScreen() {
  const { state } = useSession();
  const { me, status, refetch } = useMe();
  const { open } = useActiveRide();
  const t = useT();
  // A `me` already in hand was read before this visit. A cold start's is
  // still loading, and that load is the fresh read.
  const [stale, setStale] = useState(() => me !== null);
  const activeRideId =
    state.status === 'signedIn' && status === 'ready' && !stale
      ? (me?.activeRideId ?? null)
      : null;

  useEffect(() => {
    if (!stale) return;
    let live = true;
    // `refetch` never rejects; a failed read leaves `status` at `error`,
    // which the banner below shows, and the old `me` is not acted on.
    void refetch().then(() => {
      if (live) setStale(false);
    });
    return () => {
      live = false;
    };
  }, [stale, refetch]);

  useEffect(() => {
    if (activeRideId) open(activeRideId);
  }, [activeRideId, open]);

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'signedOut') return <Redirect href="/login" />;
  if (stale) return <Spinner />;
  if (status === 'error') {
    return (
      <Screen>
        <Banner
          tone="danger"
          text={t('driver.error.offline')}
          action={{
            label: t('driver.action.retry'),
            onPress: () => void refetch(),
          }}
        />
      </Screen>
    );
  }
  if (!me) return <Spinner />;
  return (
    <Redirect
      href={nextRoute({
        signedIn: true,
        vehicles: me.vehicles.length,
        activeRideId: me.activeRideId,
        approvalStatus: me.profile.approvalStatus,
      })}
    />
  );
}

function Spinner() {
  const t = useT();
  return (
    <View style={styles.centre}>
      <ActivityIndicator
        color={colors.accent}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t('driver.loading')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
});
