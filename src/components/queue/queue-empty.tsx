import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

const EMPTY_BODY =
  'Open any track’s menu and choose “Add to queue”. Songs line up here in the order they will play.';

/**
 * Shown when `order` is empty — nothing has ever been queued this session.
 * A played-through queue keeps its rows (dimmed) rather than landing here.
 */
export function QueueEmpty() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.wrap}>
      <View style={styles.iconPill}>
        <SymbolView
          name={{ ios: 'text.line.last.and.arrowtriangle.forward', android: 'queue_music', web: 'queue_music' }}
          size={30}
          tintColor={tc.accent}
        />
      </View>
      <Text style={styles.title} accessibilityRole="header">
        Nothing queued
      </Text>
      <Text style={styles.body}>{EMPTY_BODY}</Text>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxl,
  },
  iconPill: {
    width: 68,
    height: 68,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentBorder,
    marginBottom: spacing.lg,
  },
  title: {
    ...type.heading,
    color: c.text,
    marginBottom: spacing.sm,
  },
  body: {
    ...type.body,
    color: c.textSecondary,
    textAlign: 'center',
  },
});