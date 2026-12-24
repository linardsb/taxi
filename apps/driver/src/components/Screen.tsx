import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from '@taxi/shared';

/**
 * Every screen's frame: safe area, the theme's background, one padding.
 * `scroll` (default) keeps a form reachable above the keyboard; the home
 * screen turns it off so the toggle stays where the thumb expects it, except
 * while it shows a decision notice (#322).
 *
 * One tree for both, so turning `scroll` on or off never remounts the children:
 * a remounted `Banner` speaks again, and a screen reader loses its place. Off,
 * the content is exactly the viewport's height, as it would be in a plain view.
 */
export function Screen({
  children,
  scroll = true,
}: {
  children: ReactNode;
  scroll?: boolean;
}) {
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        scrollEnabled={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={scroll ? styles.content : styles.fixed}
      >
        <View style={styles.body}>{children}</View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { flexGrow: 1 },
  fixed: { flex: 1 },
  body: { flex: 1, padding: spacing.md, gap: spacing.md },
});
