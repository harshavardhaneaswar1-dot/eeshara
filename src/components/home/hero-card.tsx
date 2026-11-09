import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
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
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerTransport, type PlayerPhase } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

const HERO_HEIGHT = 164;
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
    // No tap-to-open: the full-screen player is archived for now and comes
    // back as the card's press action when the page is rebuilt
    // (archive/player.tsx). Play/pause still drives transport.
    return (
      <LiveHero
        track={track}
        playing={playing}
        phase={phase}
        currentTime={currentTime}
        duration={duration}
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
  onToggle,
}: {
  track: Track;
  playing: boolean;
  phase: PlayerPhase;
  currentTime: number;
  duration: number;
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
  onPress?: () => void;
  onToggle: () => void;
  progress?: SharedValue<number>;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  // Bottom-weighted scrim: art stays visible up top, text gets a dark bed.
  const heroScrim: [string, string] = [tc.fade.card, tc.scrim];
  const artwork = useVisibleArtwork(track.artwork);
  return (
    <PressableScale
      onPress={onPress}
      // The full-screen player is archived for now (archive/player.tsx), so
      // the live hero renders without an open action. `disabled` skips the
      // whole press affordance instead of a dead tap that only squishes.
      disabled={!onPress}
      style={styles.card}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={
        live
          ? onPress
            ? `Open player — ${track.title} by ${track.artist}`
            : `${track.title} by ${track.artist}`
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
          <SymbolView name={NOTE_ICON} size={34} tintColor={tc.textSecondary} />
        </View>
      )}

      <LinearGradient colors={heroScrim} locations={[0.3, 1]} style={StyleSheet.absoluteFill} />

      <View style={styles.badge}>
        <SymbolView
          name={live ? NOW_ICON : PICK_ICON}
          size={11}
          tintColor={tc.accent}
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
            <ActivityIndicator size="small" color={tc.accentInk} />
          ) : (
            <SymbolView
              name={
                live && playing
                  ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                  : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
              }
              size={22}
              tintColor={tc.accentInk}
            />
          )}
        </PressableScale>
      </View>

      {progress && <ProgressFill progress={progress} />}
    </PressableScale>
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
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: c.surfaceRaised,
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
    backgroundColor: c.glassStrong,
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
    ...type.bodySm,
    fontFamily: fonts.bodyMedium,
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
    gap: 6,
    marginTop: spacing.sm,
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
