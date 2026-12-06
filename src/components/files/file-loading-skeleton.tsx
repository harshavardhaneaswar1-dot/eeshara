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

type SkeletonKind = 'text' | 'sheet' | 'pdf';

/** Uneven line widths read as a paragraph instead of a uniform ladder. */
const TEXT_WIDTHS = ['100%', '96%', '88%', '100%', '92%', '72%', '100%', '84%'] as const;
const TEXT_PARAGRAPHS = [7, 4] as const;
const SHEET_COLUMNS = 4;
const SHEET_ROWS = 6;
const PDF_WIDTHS = ['100%', '94%', '88%', '100%', '91%', '97%', '76%', '100%', '86%'] as const;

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

/** A blank page outline so a slow PDF reads as “paper loading”, not a crash. */
function PdfSkeleton() {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.pdfPage}>
      <View style={styles.pdfTitle} />
      <View style={styles.pdfLines}>
        {Array.from({ length: 9 }, (_, line) => (
          <View
            key={line}
            style={[styles.pdfLine, { width: PDF_WIDTHS[line % PDF_WIDTHS.length] }]}
          />
        ))}
      </View>
      <View style={styles.pdfFooter} />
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
  const label =
    kind === 'sheet'
      ? 'Loading spreadsheet'
      : kind === 'pdf'
        ? 'Loading PDF'
        : 'Loading text file';

  return (
    <View style={styles.host} accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <Text style={styles.label}>Opening file…</Text>
      <Animated.View style={pulse}>
        {kind === 'sheet' ? <SheetSkeleton /> : kind === 'pdf' ? <PdfSkeleton /> : <TextSkeleton />}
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
    backgroundColor: c.surface2,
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
    backgroundColor: c.surface2,
  },
  pdfPage: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface1,
    padding: spacing.xl,
    gap: spacing.xl,
  },
  pdfTitle: {
    width: '58%',
    height: 18,
    borderRadius: radius.xs,
    backgroundColor: c.surface2,
  },
  pdfLines: {
    gap: spacing.md,
  },
  pdfLine: {
    height: 10,
    borderRadius: radius.xs,
    backgroundColor: c.glassWeak,
  },
  pdfFooter: {
    width: '28%',
    height: 10,
    marginTop: 'auto',
    borderRadius: radius.xs,
    backgroundColor: c.surface2,
  },
});
