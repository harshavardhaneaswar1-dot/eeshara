import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerTransport } from '@/state/player';
import { haptics } from '@/utils/haptics';

const HERO_HEIGHT = 164;

/** Bottom-weighted scrim: art stays visible up top, text gets a dark bed. */
const HERO_SCRIM: [string, string] = ['rgba(6, 10, 24, 0)', colors.scrim];

const NOW_ICON = { ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' } as const;
const PICK_ICON = { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' } as const;
const NOTE_ICON = { ios: 'music.note', android: 'music_note', web: 'music_note' } as const;

type HeroCardProps = {
  /** Shown before anything has played — the card becomes "Today's pick". */
  fallbackTrack?: Track;
};

/**
 * The home feed's focal point: continue-listening artwork with a play/pause
 * control and a live progress strip. Subscribes to the 1 Hz transport slice on
 * its own, so the shelves around it never re-render on a tick.
 */
export function HeroCard({ fallbackTrack }: HeroCardProps) {
  const { track, playing, phase, currentTime, duration } = usePlayerTransport();
  const { togglePlay, playTrack } = usePlayerActions();

  const live = track !== null;
  const shown = track ?? fallbackTrack;
  if (!shown) return null;

  const loading = live && phase === 'loading';
  const fraction = live && duration > 0 ? Math.min(currentTime / duration, 1) : 0;

  const start = () => {
    haptics.medium();
    playTrack(shown, { seedYouTube: true });
  };

  const toggle = () => {
    haptics.medium();
    if (live) togglePlay();
    else start();
  };

  return (
    <PressableScale
      onPress={() => {
        if (live) router.push('/player');
        else start();
      }}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={
        live
          ? `Open player — ${shown.title} by ${shown.artist}`
          : `Play today's pick — ${shown.title} by ${shown.artist}`
      }>
      {shown.artwork ? (
        <Image
          source={{ uri: shown.artwork }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={200}
          cachePolicy="disk"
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
            {shown.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {shown.artist}
          </Text>
        </View>
        <PressableScale
          onPress={toggle}
          haptic={false}
          hitSlop={8}
          style={styles.play}
          accessibilityRole="button"
          accessibilityLabel={
            live ? (playing ? 'Pause' : 'Play') : `Play ${shown.title}`
          }>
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

      {live && duration > 0 && (
        <View style={styles.progressTrack} pointerEvents="none">
          <View style={[styles.progressFill, { width: `${fraction * 100}%` }]} />
        </View>
      )}
    </PressableScale>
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
});
