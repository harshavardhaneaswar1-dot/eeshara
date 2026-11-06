import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing, type } from '@/constants/tokens';

const EMPTY_BODY =
  'Drag the grip on a row to reorder it. To add songs, open any track’s menu and choose “Add to queue”.';

/**
 * Shown when `order` is empty — nothing has ever been queued this session.
 * A played-through queue keeps its rows (dimmed) rather than landing here.
 */
export function QueueEmpty() {
  return (
    <View style={styles.wrap}>
      <View style={styles.iconPill}>
        <SymbolView
          name={{ ios: 'text.line.last.and.arrowtriangle.forward', android: 'queue_music', web: 'queue_music' }}
          size={30}
          tintColor={colors.accent}
        />
      </View>
      <Text style={styles.title} accessibilityRole="header">
        Nothing queued
      </Text>
      <Text style={styles.body}>{EMPTY_BODY}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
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
    backgroundColor: colors.accentFaint,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    marginBottom: spacing.lg,
  },
  title: {
    ...type.heading,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  body: {
    ...type.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});