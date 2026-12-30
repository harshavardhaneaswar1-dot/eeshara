import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { radius, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerTransport, type PlayerPhase } from '@/state/player';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';
import { haptics } from '@/utils/haptics';

const HERO_HEIGHT = 196;
const MAX_PICKS = 5;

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
  const styles = useThemedStyles(stylesFactory);
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const listRef = useRef<FlatList<Track>>(null);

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

  const goToPick = (next: number) => {
    if (next === index) return;
    listRef.current?.scrollToOffset({ offset: pageWidth * next, animated: true });
    setIndex(next);
    haptics.light();
  };

  return (
    <View onLayout={(event) => onLayout(event.nativeEvent.layout.width)}>
      <FlatList
        ref={listRef}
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
        renderItem={({ item, index: itemIndex }) => (
          <View style={{ width: pageWidth }}>
            <HeroCardView
              track={item}
              live={false}
              playing={false}
              loading={false}
              slideIndex={itemIndex}
              slideCount={tracks.length}
              onPress={() => onPlay(item)}
              onToggle={() => onPlay(item)}
            />
          </View>
        )}
      />

      {tracks.length > 1 && (
        <View style={styles.dots} accessibilityRole="tablist">
          {tracks.map((track, dotIndex) => {
            const active = dotIndex === index;
            return (
              <PressableScale
                key={`${track.source}:${track.id}`}
                onPress={() => goToPick(dotIndex)}
                hitSlop={spacing.sm}
                style={styles.dotButton}
                accessibilityRole="tab"
                accessibilityLabel={`Today's pick ${dotIndex + 1} of ${tracks.length}`}
                accessibilityState={{ selected: active }}
                haptic={false}>
                <View style={[styles.dot, active && styles.dotActive]} />
              </PressableScale>
            );
          })}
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
  slideIndex,
  slideCount,
}: {
  track: Track;
  live: boolean;
  playing: boolean;
  loading: boolean;
  onPress?: () => void;
  onToggle: () => void;
  progress?: SharedValue<number>;
  /** 0-based position when this card is one page of the picks carousel. */
  slideIndex?: number;
  slideCount?: number;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  // Bottom-weighted scrim: art stays visible up top, text gets a dark bed.
  const heroScrim: [string, string] = [tc.fade.card, tc.scrim];
  const artwork = useVisibleArtwork(track.artwork);
  return (
    <View style={styles.card}>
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
          <SymbolView name={NOTE_ICON} size={34} tintColor={tc.textSecondary} />
        </View>
      )}

      <LinearGradient colors={heroScrim} locations={[0.3, 1]} style={StyleSheet.absoluteFill} />
      <PressableScale
        onPress={onPress}
        disabled={!onPress}
        style={StyleSheet.absoluteFill}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={
          live
            ? `Open player — ${track.title} by ${track.artist}`
            : `Play today's pick${
                slideIndex !== undefined && slideCount
                  ? ` ${slideIndex + 1} of ${slideCount}`
                  : ''
              } — ${track.title} by ${track.artist}`
        }
        accessibilityHint={onPress ? (live ? 'Opens the full player' : 'Starts playback') : undefined}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill} />
      </PressableScale>

      <View style={styles.badge} pointerEvents="none">
        <SymbolView
          name={live ? NOW_ICON : PICK_ICON}
          size={11}
          tintColor={tc.accent}
        />
        <Text style={styles.badgeText}>
          {live ? (playing ? 'NOW PLAYING' : 'PAUSED') : "TODAY'S PICK"}
        </Text>
      </View>

      <View style={styles.body} pointerEvents="box-none">
        <View style={styles.meta} pointerEvents="none">
          <Text numberOfLines={2} style={styles.title}>
            {track.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
          </Text>
        </View>
        <PressableScale
          onPress={onToggle}
          haptic={false}
          hitSlop={8}
          style={styles.play}
          accessibilityRole="button"
          accessibilityLabel={live ? (playing ? 'Pause' : 'Play') : `Play ${track.title}`}>
          {loading ? (
            <ActivityIndicator size="small" color={tc.onAccent} />
          ) : (
            <SymbolView
              name={
                live && playing
                  ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                  : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
              }
              size={22}
              tintColor={tc.onAccent}
            />
          )}
        </PressableScale>
      </View>

      {progress && <ProgressFill progress={progress} />}
    </View>
  );
}

function ProgressFill({ progress }: { progress: SharedValue<number> }) {
  const styles = useThemedStyles(stylesFactory);
  const fillStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%`,
  }));

  return (
    <View style={styles.progressTrack} pointerEvents="none">
      <Animated.View style={[styles.progressFill, fillStyle]} />
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  card: {
    height: HERO_HEIGHT,
    borderRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: c.surface2,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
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
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  badgeText: {
    ...type.label,
    letterSpacing: 0.8,
    color: c.accent,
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
    color: c.text,
    textShadowColor: c.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 8,
  },
  artist: {
    ...type.bodyMedium,
    color: c.textSecondary,
    textShadowColor: c.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  play: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: c.glass,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: c.accent,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xs,
  },
  dotButton: {
    width: 24,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: c.hairlineSoft,
  },
  dotActive: {
    width: 18,
    backgroundColor: c.accent,
  },
});
