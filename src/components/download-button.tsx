import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { Alert, StyleSheet, Text, View } from 'react-native';

import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { colors, radius, type } from '@/constants/tokens';
import { useDownloads } from '@/state/downloads';

type Props = {
  track: Track;
  /** Diameter of the touch target. Defaults to 36. */
  size?: number;
};

type ButtonIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

/**
 * Offline toggle driven ONLY by `useDownloads()`: idle download affordance,
 * live percent while fetching, filled check when stored, and an error badge
 * that retries on tap. Removing a finished download asks first — an
 * accidental tap would otherwise drop audio that cost data to fetch.
 */
export function DownloadButton({ track, size = 36 }: Props) {
  const { status, progress, toggleDownload } = useDownloads();
  const state = status(track.id);
  const fraction = progress(track.id);

  const icon: ButtonIcon =
    state === 'done'
      ? { ios: 'checkmark.circle.fill', android: 'download_done', web: 'download_done' }
      : state === 'error'
        ? { ios: 'exclamationmark.circle', android: 'error', web: 'error' }
        : { ios: 'arrow.down.circle', android: 'download', web: 'download' };

  const tint =
    state === 'done' ? colors.accent : state === 'error' ? colors.danger : colors.textSecondary;

  const accessibilityLabel =
    state === 'done'
      ? `Downloaded ${track.title}, remove download`
      : state === 'downloading'
        ? `Downloading ${track.title}, ${Math.round(fraction * 100)} percent, tap to cancel`
        : state === 'error'
          ? `Download failed for ${track.title}, tap to retry`
          : `Download ${track.title} for offline`;

  const onPress = () => {
    if (state === 'downloading') {
      toggleDownload(track);
      return;
    }
    if (state === 'done') {
      Alert.alert(
        'Remove download?',
        `“${track.title}” will be deleted from offline storage.`,
        [
          { text: 'Keep', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => toggleDownload(track) },
        ],
      );
      return;
    }
    toggleDownload(track);
  };

  return (
    <PressableScale
      onPress={onPress}
      hitSlop={10}
      style={[styles.button, { width: size, height: Math.max(size, 44) }]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}>
      <View style={styles.inner}>
        <SymbolView name={icon} size={20} tintColor={tint} />
        {state === 'downloading' && (
          <Text style={styles.percent}>{`${Math.round(fraction * 100)}%`}</Text>
        )}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  inner: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  percent: {
    ...type.micro,
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
});
