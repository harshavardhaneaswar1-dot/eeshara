import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { radius, spacing, type } from '@/constants/tokens';
import { useDownloads } from '@/state/downloads';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type Props = {
  track: Track;
  /** Diameter of the touch target. Defaults to 36. */
  size?: number;
  /**
   * Optional visible label. When set the control becomes a horizontal chip, so
   * the label itself is part of the press target instead of sitting next to a
   * button that ignores taps on the text.
   */
  label?: string;
};

type ButtonIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

/**
 * Offline toggle driven ONLY by `useDownloads()`: idle download affordance,
 * live percent while fetching, filled check when stored, and an error badge
 * that retries on tap. Removing a finished download is immediate — the filled
 * check itself is the "already saved" signal, so no confirmation sheet
 * interrupts an intentional tap.
 */
export function DownloadButton({ track, size = 36, label }: Props) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { status, progress, toggleDownload } = useDownloads();
  const state = status(track.id);
  const fraction = progress(track.id);
  // -1 means the server omitted Content-Length. There is no percentage to
  // report, so show an ellipsis instead of a misleading "0%".
  const percentLabel = fraction >= 0 ? `${Math.round(fraction * 100)}%` : '…';

  const icon: ButtonIcon =
    state === 'done'
      ? { ios: 'checkmark.circle.fill', android: 'download_done', web: 'download_done' }
      : state === 'error'
        ? { ios: 'exclamationmark.circle', android: 'error', web: 'error' }
        : { ios: 'arrow.down.circle', android: 'download', web: 'download' };

  const tint =
    state === 'done' ? tc.accent : state === 'error' ? tc.danger : tc.textSecondary;

  const accessibilityLabel =
    state === 'done'
      ? `Downloaded ${track.title}, remove download`
      : state === 'downloading'
        ? fraction >= 0
          ? `Downloading ${track.title}, ${Math.round(fraction * 100)} percent, tap to cancel`
          : `Downloading ${track.title}, tap to cancel`
        : state === 'error'
          ? `Download failed for ${track.title}, tap to retry`
          : `Download ${track.title} for offline`;

  const onPress = () => toggleDownload(track);

  return (
    <PressableScale
      onPress={onPress}
      hitSlop={10}
      style={[
        styles.button,
        label
          ? styles.buttonLabeled
          : { width: size, height: Math.max(size, 44) },
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}>
      <View style={label ? styles.innerRow : styles.inner}>
        <SymbolView name={icon} size={20} tintColor={tint} />
        {state === 'downloading' && !label && (
          <Text style={styles.percent}>{percentLabel}</Text>
        )}
        {label ? <Text style={styles.label}>{label}</Text> : null}
        {state === 'downloading' && label ? (
          <Text style={styles.percent}>{percentLabel}</Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  buttonLabeled: {
    height: 44,
    paddingHorizontal: spacing.sm,
  },
  inner: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  label: {
    ...type.label,
    color: c.textSecondary,
  },
  percent: {
    ...type.micro,
    color: c.accent,
    fontVariant: ['tabular-nums'],
  },
});
