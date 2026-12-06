import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import type { Palette } from '@/theme/palettes';

type Props = {
  palette: Palette;
  active: boolean;
  onPress: () => void;
  /** Optional extra line under the name, e.g. "Active" or a description. */
  note?: string;
};

/**
 * A palette card that previews the thing being chosen.
 *
 * The old picker showed a two-colour gradient chip, which said nothing about
 * how a theme would actually read: background, surface, body text and accent
 * all matter more than the gradient. This renders a miniature mini-player in
 * the target palette over the live card, so the choice is legible at a glance.
 */
export function ThemePreviewCard({ palette, active, onPress, note }: Props) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const p = palette.colors;

  return (
    <PressableScale
      onPress={onPress}
      style={[styles.card, active && styles.cardActive]}
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}
      accessibilityLabel={`${palette.label} theme${active ? ', selected' : ''}`}>
      <View
        style={[styles.preview, { backgroundColor: p.bg, borderColor: p.hairline }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        <LinearGradient
          colors={palette.swatch}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.art}
        />
        <View style={styles.lines}>
          <View style={[styles.titleLine, { backgroundColor: p.text }]} />
          <View style={[styles.subLine, { backgroundColor: p.textSecondary }]} />
          <View style={[styles.progressTrack, { backgroundColor: p.surface2 }]}>
            <View style={[styles.progressFill, { backgroundColor: p.accent }]} />
          </View>
        </View>
        <View style={[styles.play, { backgroundColor: p.accent }]}>
          <SymbolView
            name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
            size={10}
            tintColor={p.onAccent}
          />
        </View>
      </View>

      <View style={styles.labelRow}>
        <Text numberOfLines={1} style={styles.label}>
          {palette.label}
        </Text>
        {active ? (
          <SymbolView
            name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }}
            size={16}
            tintColor={tc.accent}
          />
        ) : null}
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </PressableScale>
  );
}

type AutoThemeCardProps = {
  active: boolean;
  /** Palette used whenever a cover has no readable colour. */
  fallback: Palette;
  onPress: () => void;
};

/**
 * The "Auto" appearance choice. Unlike the palette cards this is a switch:
 * turning it on recolours the whole app from each song's artwork; turning it
 * off restores the selected palette. The preview mixes several hues to read as
 * "artwork", and its mini-player uses the fallback palette underneath.
 */
export function AutoThemeCard({ active, fallback, onPress }: AutoThemeCardProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const f = fallback.colors;

  return (
    <PressableScale
      onPress={onPress}
      style={[styles.card, styles.autoCard, active && styles.cardActive]}
      accessibilityRole="switch"
      accessibilityState={{ checked: active }}
      accessibilityLabel="Auto theme, follows the song artwork"
      accessibilityHint={
        active
          ? 'Turns artwork colours off and uses the selected colour everywhere'
          : 'Colours the whole app from each song artwork'
      }>
      <View
        style={[styles.preview, { backgroundColor: f.bg, borderColor: f.hairline }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        <LinearGradient
          colors={['#fb7185', '#fbbf24', '#34d399', '#38bdf8', '#a78bfa']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.art}
        />
        <View style={styles.lines}>
          <View style={[styles.titleLine, { backgroundColor: f.text }]} />
          <View style={[styles.subLine, { backgroundColor: f.textSecondary }]} />
          <View style={[styles.progressTrack, { backgroundColor: f.surface2 }]}>
            <View style={[styles.progressFill, { backgroundColor: f.accent }]} />
          </View>
        </View>
        <View style={[styles.play, { backgroundColor: f.accent }]}>
          <SymbolView
            name={{ ios: 'wand.and.stars', android: 'auto_awesome', web: 'auto_awesome' }}
            size={10}
            tintColor={f.onAccent}
          />
        </View>
      </View>

      <View style={styles.labelRow}>
        <Text numberOfLines={1} style={styles.label}>
          Auto
        </Text>
        {active ? (
          <SymbolView
            name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }}
            size={16}
            tintColor={tc.accent}
          />
        ) : null}
      </View>
      <Text style={styles.note}>
        {active
          ? `Song artwork · ${fallback.label} as fallback`
          : 'Colours the app from each song'}
      </Text>
    </PressableScale>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  card: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: '46%',
    borderRadius: radius.md2,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  cardActive: {
    borderColor: c.accent,
    backgroundColor: c.accentSoft,
  },
  // Artwork-following is a page-level switch, so it gets the full row above
  // the palette grid instead of competing with a colour card for width.
  autoCard: {
    flexBasis: '100%',
    minWidth: '100%',
  },
  preview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs2,
    padding: spacing.xs2,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  art: {
    width: 28,
    height: 28,
    borderRadius: radius.xs,
  },
  lines: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  titleLine: {
    width: '72%',
    height: 4,
    borderRadius: radius.pill,
    opacity: 0.9,
  },
  subLine: {
    width: '46%',
    height: 3,
    borderRadius: radius.pill,
    opacity: 0.7,
  },
  progressTrack: {
    width: '100%',
    height: 2,
    marginTop: 1,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  progressFill: {
    width: '42%',
    height: '100%',
    borderRadius: radius.pill,
  },
  play: {
    width: 18,
    height: 18,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  label: {
    ...type.bodySemiBold,
    color: c.text,
    flex: 1,
  },
  note: {
    ...type.caption,
    color: c.textSecondary,
    marginTop: -spacing.xs,
  },
});
