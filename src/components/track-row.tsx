import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatTime } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { rowArtwork } from '@/utils/thumb-artwork';

export const TRACK_ROW_HEIGHT = 64;

type TrackRowProps = {
  track: Track;
  onPress?: () => void;
};

function TrackRowImpl({ track, onPress }: TrackRowProps) {
  const isYoutube = track.source === 'youtube';

  return (
    <View style={styles.rowWrap}>
      <PressableScale
        onPress={onPress}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={`${track.title} by ${track.artist}`}>
        {track.artwork ? (
          <Image
            source={{ uri: rowArtwork(track.artwork) }}
            style={styles.art}
            contentFit="cover"
            transition={150}
            cachePolicy="memory-disk"
          />
        ) : (
          <View style={[styles.art, styles.artFallback]}>
            <SymbolView
              name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              size={20}
              tintColor={colors.textSecondary}
            />
          </View>
        )}
        <View style={styles.meta}>
          <Text numberOfLines={1} style={styles.title}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
            {track.year ? ` • ${track.year}` : ''}
          </Text>
        </View>
        {track.hasLyrics === true && (
          <View style={[styles.sourceBadge, styles.badgeLyrics]} accessibilityLabel="Has lyrics">
            <Text style={[styles.sourceLabel, styles.labelLyrics]}>Lyrics</Text>
          </View>
        )}
        <View style={[styles.sourceBadge, isYoutube ? styles.badgeYt : styles.badgeJio]}>
          <Text style={[styles.sourceLabel, isYoutube && styles.labelYt]}>
            {isYoutube ? 'YT' : 'Jio'}
          </Text>
        </View>
        <Text style={styles.duration}>{formatTime(track.duration)}</Text>
      </PressableScale>
    </View>
  );
}

export const TrackRow = memo(TrackRowImpl);

const styles = StyleSheet.create({
  rowWrap: {
    height: TRACK_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  row: {
    flex: 1,
    height: TRACK_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  art: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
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
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
  },
  artist: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  duration: {
    ...type.bodySm,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  sourceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.xs,
    borderWidth: 1,
  },
  badgeJio: {
    backgroundColor: colors.amberSoft,
    borderColor: colors.amberBorder,
  },
  badgeYt: {
    backgroundColor: colors.ytSoft,
    borderColor: colors.ytBorder,
  },
  badgeLyrics: {
    backgroundColor: colors.accentFaint,
    borderColor: colors.accentBorder,
  },
  sourceLabel: {
    ...type.micro,
    color: colors.amber,
  },
  labelYt: {
    color: colors.ytRed,
  },
  labelLyrics: {
    color: colors.accent,
  },
});
