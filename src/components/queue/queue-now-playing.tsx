import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatTime } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { colors, radius, spacing, type } from '@/constants/tokens';
import { usePlayerTransport } from '@/state/player';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';

type QueueNowPlayingProps = {
  track: Track;
  /** The queue page sits on top of the player; opening means going back down. */
  onOpen: () => void;
};

/**
 * Pinned anchor above the running order.
 *
 * This used to be a row inside the list, which meant the playing song drifted
 * down the page as more tracks were played. Here it stays put, carries the
 * live timeline, and is the one obvious way back to the player.
 *
 * It subscribes to the transport slice on purpose: this is the only component
 * on the queue page that needs the 1 Hz tick, so the rows below stay still.
 */
export function QueueNowPlaying({ track, onOpen }: QueueNowPlayingProps) {
  const { phase, playing, currentTime, duration } = usePlayerTransport();
  const artworkUri = useMemo(
    () => (track.artwork ? rowArtwork(track.artwork) : null),
    [track.artwork],
  );
  const visibleArtwork = useVisibleArtwork(artworkUri);
  const total = duration > 0 ? duration : track.duration;
  const progress = total > 0 ? Math.min(1, Math.max(0, currentTime / total)) : 0;
  const status = phase === 'loading' ? 'Loading' : playing ? 'Playing now' : 'Paused';

  return (
    <PressableScale
      onPress={() => {
        haptics.light();
        onOpen();
      }}
      haptic={false}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={`${status}: ${track.title} by ${track.artist}`}
      accessibilityHint="Opens the full player">
      <View style={styles.top}>
        {visibleArtwork ? (
          <Image
            source={{ uri: visibleArtwork }}
            style={styles.art}
            contentFit="cover"
            transition={150}
            cachePolicy="disk"
            recyclingKey={track.id}
          />
        ) : (
          <View style={[styles.art, styles.artFallback]}>
            <SymbolView
              name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              size={22}
              tintColor={colors.textSecondary}
            />
          </View>
        )}

        <View style={styles.meta}>
          <View style={styles.statusRow}>
            <SymbolView
              name={{ ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }}
              size={13}
              tintColor={playing ? colors.accent : colors.textSecondary}
            />
            <Text style={[styles.status, playing && styles.statusPlaying]}>{status}</Text>
          </View>
          <Text numberOfLines={1} style={styles.title}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
          </Text>
        </View>
      </View>

      {total > 0 && (
        <View style={styles.progressBlock}>
          <View
            style={styles.progressTrack}
            accessibilityRole="progressbar"
            accessibilityLabel="Current song progress"
            accessibilityValue={{
              min: 0,
              max: Math.round(total),
              now: Math.round(Math.min(currentTime, total)),
            }}>
            <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
          </View>
          <View style={styles.timeRow}>
            <Text style={styles.time}>{formatTime(currentTime)}</Text>
            <Text style={styles.time}>{formatTime(total)}</Text>
          </View>
        </View>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.lg,
    padding: spacing.md,
    gap: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accentFaint,
    borderWidth: 1,
    borderColor: colors.accentLine,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  art: {
    width: 56,
    height: 56,
    borderRadius: radius.md2,
    backgroundColor: colors.surface,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  meta: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: 1,
  },
  status: {
    ...type.label,
    color: colors.textSecondary,
  },
  statusPlaying: {
    color: colors.accent,
  },
  title: {
    ...type.heading,
    color: colors.text,
  },
  artist: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  progressBlock: {
    gap: 5,
  },
  progressTrack: {
    height: 3,
    borderRadius: radius.progress,
    backgroundColor: colors.glass,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.progress,
    backgroundColor: colors.accent,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  time: {
    ...type.timecode,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
});
