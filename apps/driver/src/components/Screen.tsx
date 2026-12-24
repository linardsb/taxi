import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from '@taxi/shared';

/**
 * Every screen's frame: safe area, the theme's background, one padding.
 * `scroll` (default) keeps a form reachable above the keyboard; the offer card
 * and the trip list turn it off, and a list must: it scrolls itself.
 *
 * `scrollEnabled` is for a screen that scrolls only some of the time (home,
 * while it shows a decision notice, #322). Switching it keeps the same tree, so
 * the children never remount: a remounted `Banner` speaks again, and a screen
 * reader loses its place. Off, the content is exactly the viewport's height,
 * as it would be in a plain view.
 */
export function Screen({
  children,
  scroll = true,
  scrollEnabled = true,
}: {
  children: ReactNode;
  scroll?: boolean;
  scrollEnabled?: boolean;
}) {
  const body = <View style={styles.body}>{children}</View>;
  return (
    <SafeAreaView style={styles.safe}>
      {scroll ? (
        <ScrollView
          scrollEnabled={scrollEnabled}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={scrollEnabled ? styles.content : styles.fixed}
        >
          {body}
        </ScrollView>
      ) : (
        body
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { flexGrow: 1 },
  fixed: { flex: 1 },
  body: { flex: 1, padding: spacing.md, gap: spacing.md },
});
