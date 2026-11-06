import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { colors, fade, fonts, radius, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerTransport, type PlayerPhase } from '@/state/player';
import { haptics } from '@/utils/haptics';

const HERO_HEIGHT = 164;
const MAX_PICKS = 5;

/** Bottom-weighted scrim: art stays visible up top, text gets a dark bed. */
const HERO_SCRIM: [string, string] = [fade.card, colors.scrim];

const NOW_ICON = { ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' } as const;
const PICK_ICON = { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' } as const;
const NOTE_ICON = { ios: 'music.note', android: 'music_note', web: 'music_note' } as const;

type HeroCardProps = {
  /** Shown before anything has played — the card becomes "Today's pick". */
  fallbackTracks?: Track[];
};

/**
 * The home feed's focal point: continue-listening artwork with a play/pause
 * control and a live progress strip. Subscribes to the 1 Hz transport slice on
 * its own, so the shelves around it never re-render on a tick.
 *
 * When nothing is playing, the card becomes a small paged deck of today's
 * picks. A horizontal swipe browses the picks; tapping one starts it.
 */
export function HeroCard({ fallbackTracks = [] }: HeroCardProps) {
  const { track, playing, phase, currentTime, duration } = usePlayerTransport();
  const { togglePlay, playTrack } = usePlayerActions();

  const picks = useMemo(() => fallbackTracks.slice(0, MAX_PICKS), [fallbackTracks]);

  if (track) {
    return (
      <LiveHero
        track={track}
        playing={playing}
        phase={phase}
        currentTime={currentTime}
        duration={duration}
        onOpen={() => router.push('/player')}
        onToggle={() => {
          haptics.medium();
          togglePlay();
        }}
      />
    );
  }

  if (picks.length === 0) return null;

  return (
    <PickCarousel
      tracks={picks}
      onPlay={(picked) => {
        haptics.medium();
        playTrack(picked, { withRecommendations: false });
      }}
    />
  );
}

function LiveHero({
  track,
  playing,
  phase,
  currentTime,
  duration,
  onOpen,
  onToggle,
}: {
  track: Track;
  playing: boolean;
  phase: PlayerPhase;
  currentTime: number;
  duration: number;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    const fraction = duration > 0 ? Math.min(currentTime / duration, 1) : 0;
    progress.value = withTiming(fraction, { duration: 320, easing: Easing.linear });
    // progress is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime, duration]);

  return (
    <HeroCardView
      track={track}
      live
      playing={playing}
      loading={phase === 'loading'}
      onPress={onOpen}
      onToggle={onToggle}
      progress={duration > 0 ? progress : undefined}
    />
  );
}

function PickCarousel({
  tracks,
  onPlay,
}: {
  tracks: Track[];
  onPlay: (track: Track) => void;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);

  // Fall back to the screen width until onLayout reports the exact card width.
  const pageWidth = width || Math.max(windowWidth - spacing.lg * 2, 1);

  const onLayout = (nextWidth: number) => {
    if (nextWidth > 0 && Math.abs(nextWidth - width) > 1) setWidth(nextWidth);
  };

  const onMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / pageWidth);
    if (next === index || next < 0 || next >= tracks.length) return;
    setIndex(next);
    haptics.light();
  };

  return (
    <View onLayout={(event) => onLayout(event.nativeEvent.layout.width)}>
      <FlatList
        data={tracks}
        horizontal
        pagingEnabled
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        keyExtractor={(track) => `${track.source}:${track.id}`}
        extraData={pageWidth}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        windowSize={2}
        decelerationRate="fast"
        getItemLayout={(_, itemIndex) => ({
          length: pageWidth,
          offset: pageWidth * itemIndex,
          index: itemIndex,
        })}
        onMomentumScrollEnd={onMomentumEnd}
        renderItem={({ item }) => (
          <View style={{ width: pageWidth }}>
            <HeroCardView
              track={item}
              live={false}
              playing={false}
              loading={false}
              onPress={() => onPlay(item)}
              onToggle={() => onPlay(item)}
            />
          </View>
        )}
      />

      {tracks.length > 1 && (
        <View
          style={styles.dots}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          {tracks.map((track, dotIndex) => (
            <View
              key={`${track.source}:${track.id}`}
              style={[styles.dot, dotIndex === index && styles.dotActive]}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function HeroCardView({
  track,
  live,
  playing,
  loading,
  onPress,
  onToggle,
  progress,
}: {
  track: Track;
  live: boolean;
  playing: boolean;
  loading: boolean;
  onPress: () => void;
  onToggle: () => void;
  progress?: SharedValue<number>;
}) {
  const artwork = useVisibleArtwork(track.artwork);
  return (
    <PressableScale
      onPress={onPress}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={
        live
          ? `Open player — ${track.title} by ${track.artist}`
          : `Play today's pick — ${track.title} by ${track.artist}`
      }>
      {artwork ? (
        <Image
          source={{ uri: artwork }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={200}
          cachePolicy="disk"
          recyclingKey={`${track.source}:${track.id}`}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.artFallback]}>
          <SymbolView name={NOTE_ICON} size={34} tintColor={colors.textSecondary} />
        </View>
      )}

      <LinearGradient colors={HERO_SCRIM} locations={[0.3, 1]} style={StyleSheet.absoluteFill} />

      <View style={styles.badge}>
        <SymbolView
          name={live ? NOW_ICON : PICK_ICON}
          size={11}
          tintColor={colors.accent}
        />
        <Text style={styles.badgeText}>
          {live ? (playing ? 'NOW PLAYING' : 'PAUSED') : "TODAY'S PICK"}
        </Text>
      </View>

      <View style={styles.body}>
        <View style={styles.meta}>
          <Text numberOfLines={2} style={styles.title}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
          </Text>
        </View>
        <PressableScale
          onPress={onToggle}
          // The card itself is pressable. Without this the web click bubbles
          // and the play button also opens the player.
          onPressIn={(event) => event.stopPropagation()}
          haptic={false}
          hitSlop={8}
          style={styles.play}
          accessibilityRole="button"
          accessibilityLabel={live ? (playing ? 'Pause' : 'Play') : `Play ${track.title}`}>
          {loading ? (
            <ActivityIndicator size="small" color={colors.accentInk} />
          ) : (
            <SymbolView
              name={
                live && playing
                  ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                  : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
              }
              size={22}
              tintColor={colors.accentInk}
            />
          )}
        </PressableScale>
      </View>

      {progress && <ProgressFill progress={progress} />}
    </PressableScale>
  );
}

function ProgressFill({ progress }: { progress: SharedValue<number> }) {
  const fillStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%`,
  }));

  return (
    <View style={styles.progressTrack} pointerEvents="none">
      <Animated.View style={[styles.progressFill, fillStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    height: HERO_HEIGHT,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    justifyContent: 'flex-end',
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  badgeText: {
    ...type.label,
    letterSpacing: 0.8,
    color: colors.accent,
  },
  body: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.md,
    padding: spacing.lg,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.display,
    color: colors.text,
    textShadowColor: colors.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 8,
  },
  artist: {
    ...type.bodySm,
    fontFamily: fonts.bodyMedium,
    color: colors.textSecondary,
    textShadowColor: colors.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  play: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: colors.glass,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: spacing.sm,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.hairlineSoft,
  },
  dotActive: {
    width: 18,
    backgroundColor: colors.accent,
  },
});
