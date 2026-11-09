import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type SkeletonKind = 'text' | 'sheet';

/** Uneven line widths read as a paragraph instead of a uniform ladder. */
const TEXT_WIDTHS = ['100%', '96%', '88%', '100%', '92%', '72%', '100%', '84%'] as const;
const TEXT_PARAGRAPHS = [7, 4] as const;
const SHEET_COLUMNS = 4;
const SHEET_ROWS = 6;

/** Same pulse rhythm as SkeletonShelf/SkeletonRows, kept local to the viewer. */
function usePulse() {
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(0.45);

  useEffect(() => {
    if (reduceMotion) {
      pulse.value = withTiming(0.6, { duration: 0 });
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.85, { duration: 720, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.45, { duration: 720, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      true,
    );
    return () => {
      pulse.value = withTiming(0.45, { duration: 0 });
    };
  }, [pulse, reduceMotion]);

  return useAnimatedStyle(() => ({ opacity: pulse.value }));
}

function TextSkeleton() {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.textBody}>
      {TEXT_PARAGRAPHS.map((lineCount, paragraph) => (
        <View key={paragraph} style={styles.paragraph}>
          {Array.from({ length: lineCount }, (_, index) => (
            <View
              key={index}
              style={[
                styles.line,
                { width: TEXT_WIDTHS[(paragraph + index) % TEXT_WIDTHS.length] },
              ]}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function SheetSkeleton() {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.sheetBody}>
      <View style={styles.sheetRow}>
        {Array.from({ length: SHEET_COLUMNS }, (_, column) => (
          <View key={column} style={[styles.sheetCell, styles.sheetHeaderCell]} />
        ))}
      </View>
      {Array.from({ length: SHEET_ROWS }, (_, row) => (
        <View key={row} style={styles.sheetRow}>
          {Array.from({ length: SHEET_COLUMNS }, (_, column) => (
            <View key={column} style={styles.sheetCell} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * Placeholder shown while a text file or spreadsheet is read. It mirrors the
 * shape of the content that is about to appear, so the layout does not jump
 * from a centred spinner to a full page.
 */
export function FileLoadingSkeleton({ kind }: { kind: SkeletonKind }) {
  const styles = useThemedStyles(stylesFactory);
  const pulse = usePulse();
  const label = kind === 'sheet' ? 'Loading spreadsheet' : 'Loading text file';

  return (
    <View style={styles.host} accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <Text style={styles.label}>Opening file…</Text>
      <Animated.View style={pulse}>
        {kind === 'sheet' ? <SheetSkeleton /> : <TextSkeleton />}
      </Animated.View>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  host: {
    flex: 1,
    paddingTop: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  label: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    marginBottom: spacing.lg,
  },
  textBody: {
    gap: spacing.xl,
  },
  paragraph: {
    gap: spacing.sm,
  },
  line: {
    height: 12,
    borderRadius: radius.xs,
    backgroundColor: c.surfaceRaised,
  },
  sheetBody: {
    gap: spacing.xs,
  },
  sheetRow: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  sheetCell: {
    flex: 1,
    height: 34,
    borderRadius: radius.xs,
    backgroundColor: c.glassWeak,
  },
  sheetHeaderCell: {
    backgroundColor: c.surfaceRaised,
  },
});
