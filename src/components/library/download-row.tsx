import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo, useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { rowArtwork } from '@/utils/thumb-artwork';

type Props = {
  track: Track;
  /** 0..1, or -1 when the server did not report a content length. */
  progress: number;
  onCancel: () => void;
};

/**
 * In-flight download row for the Downloads page. Completed tracks render as
 * normal TrackRows below it; this row only exists while bytes are moving and
 * exposes the live percentage plus a cancel action.
 */
function DownloadRowImpl({ track, progress, onCancel }: Props) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const artwork = useVisibleArtwork(track.artwork ? rowArtwork(track.artwork) : undefined);
  const known = progress >= 0;
  const percent = known ? Math.round(Math.min(Math.max(progress, 0), 1) * 100) : 0;
  const reduceMotion = useReducedMotion();
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (known || reduceMotion) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.25, { duration: 700 }),
        withTiming(1, { duration: 700 }),
      ),
      -1,
      true,
    );
    return () => {
      cancelAnimation(pulse);
    };
  }, [known, pulse, reduceMotion]);

  const unknownStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <View style={styles.wrap}>
      {artwork ? (
        <Image
          source={{ uri: artwork }}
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
            size={20}
            tintColor={tc.textSecondary}
          />
        </View>
      )}

      <View style={styles.meta}>
        <Text numberOfLines={1} style={styles.title}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={styles.artist}>
          {track.artist}
        </Text>
        <View
          style={styles.progressTrack}
          accessibilityRole="progressbar"
          accessibilityLabel={`Downloading ${track.title}`}
          accessibilityValue={known ? { min: 0, max: 100, now: percent } : undefined}>
          {known ? (
            <View style={[styles.progressFill, { width: `${percent}%` }]} />
          ) : (
            <Animated.View style={[styles.progressFill, styles.progressUnknown, unknownStyle]} />
          )}
        </View>
      </View>

      <View style={styles.right}>
        <Text style={styles.percent}>{known ? `${percent}%` : '…'}</Text>
        <PressableScale
          onPress={onCancel}
          hitSlop={8}
          style={styles.cancel}
          accessibilityRole="button"
          accessibilityLabel={`Cancel download of ${track.title}`}
          accessibilityHint="Stops the download and removes it from Downloads">
          <SymbolView
            name={{ ios: 'xmark', android: 'close', web: 'close' }}
            size={15}
            tintColor={tc.danger}
          />
        </PressableScale>
      </View>
    </View>
  );
}

export const DownloadRow = memo(DownloadRowImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
  },
  art: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: c.surface1,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.bodySemiBold,
    color: c.text,
  },
  artist: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  progressTrack: {
    height: 6,
    marginTop: spacing.xs2,
    borderRadius: radius.pill,
    backgroundColor: c.surface3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  progressUnknown: {
    width: '35%',
  },
  right: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 2,
    minWidth: 40,
  },
  percent: {
    ...type.micro,
    color: c.accent,
    fontVariant: ['tabular-nums'],
  },
  cancel: {
    width: control.touch,
    height: control.touch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
  },
});
