import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatTime } from '@/api/jiosaavn';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type NitroTrack = {
  id: string;
  title: string;
  artist: string;
  artwork: string | null;
  duration: number;
};

type NowPlaying = {
  currentTrack: NitroTrack | null;
  currentState: string;
  currentPosition: number;
  totalDuration: number;
};

type NitroPlayerModule = {
  TrackPlayer: {
    configure: (opts: unknown) => Promise<void>;
    play: () => Promise<void>;
    pause: () => Promise<void>;
    skipToPrevious: () => Promise<void>;
    skipToNext: () => Promise<void>;
  };
  useNowPlaying: () => NowPlaying;
};

/**
 * Full-screen music player built on `react-native-nitro-player`.
 *
 * The nitro player is a native TurboModule library — it is unavailable in
 * Expo Go (no dev build). The outer component lazy-loads it so the route never
 * crashes on import and renders a polite fallback; the inner component is only
 * mounted once the module has loaded, so its nitro hook is never called
 * conditionally.
 */
export function FullscreenPlayer() {
  const styles = useThemedStyles(stylesFactory);
  const [nitro, setNitro] = useState<NitroPlayerModule | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mod = (await import(
          /* webpackIgnore: true */ 'react-native-nitro-player'
        )) as unknown as NitroPlayerModule;
        if (!cancelled) setNitro(mod);
      } catch {
        // react-native-nitro-modules / react-native-nitro-player are native
        // TurboModules; unavailable in Expo Go / without a dev build. That's
        // expected - render the fallback below instead of crashing.
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <View style={styles.root} accessibilityLabel="Loading full screen player">
        <Text style={styles.empty}>Loading player…</Text>
      </View>
    );
  }

  if (!nitro) {
    return (
      <View style={styles.root} accessibilityLabel="Full screen player unavailable">
        <Text style={styles.empty}>
          Full screen player needs the full app build. Update Eeshara or install the
          latest APK, then open this page again.
        </Text>
      </View>
    );
  }

  return <NitroPlayerView nitro={nitro} />;
}

/**
 * The nitro-backed view. Mounted only after the native module has loaded, so
 * `useNowPlaying` is called unconditionally for this component's whole life.
 */
function NitroPlayerView({ nitro }: { nitro: NitroPlayerModule }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const now = nitro.useNowPlaying();
  const track = now.currentTrack;
  const playing = now.currentState === 'playing';
  const position = now.currentPosition;
  const duration = now.totalDuration;

  const progress = useMemo(
    () => (duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0),
    [duration, position],
  );
  const toggle = useCallback(() => {
    if (playing) nitro.TrackPlayer.pause();
    else nitro.TrackPlayer.play();
  }, [nitro, playing]);

  return (
    <ArtworkVisibilityProvider>
      <View style={styles.root} accessibilityRole="summary" accessibilityLabel="Full screen player">
        {track ? (
          <View style={styles.artWrap}>
            <Image
              source={{ uri: track.artwork ?? undefined }}
              style={styles.art}
              contentFit="cover"
            />
            <View style={styles.scrim} />
            <View style={styles.content}>
              <Text style={styles.title} numberOfLines={2}>
                {track.title}
              </Text>
              <Text style={styles.artist} numberOfLines={1}>
                {track.artist}
              </Text>
              <View style={styles.controls}>
                <PressableScale
                  style={styles.iconButton}
                  onPress={() => nitro.TrackPlayer.skipToPrevious()}
                  accessibilityRole="button"
                  accessibilityLabel="Previous track">
                  <SymbolView
                    name={{ ios: 'backward.fill', android: 'skip_previous', web: 'skip_previous' }}
                    size={22}
                    tintColor={tc.text}
                  />
                </PressableScale>
                <PressableScale
                  style={styles.playButton}
                  onPress={toggle}
                  accessibilityRole="button"
                  accessibilityLabel={playing ? 'Pause' : 'Play'}>
                  <SymbolView
                    name={
                      playing
                        ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                        : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
                    }
                    size={26}
                    tintColor={tc.onAccent}
                  />
                </PressableScale>
                <PressableScale
                  style={styles.iconButton}
                  onPress={() => nitro.TrackPlayer.skipToNext()}
                  accessibilityRole="button"
                  accessibilityLabel="Next track">
                  <SymbolView
                    name={{ ios: 'forward.fill', android: 'skip_next', web: 'skip_next' }}
                    size={22}
                    tintColor={tc.text}
                  />
                </PressableScale>
              </View>
              <View style={styles.times}>
                <Text style={styles.time}>{formatTime(Math.max(0, position))}</Text>
                <Text style={styles.time}>{formatTime(Math.max(0, duration))}</Text>
              </View>
              <View style={styles.bar} accessible accessibilityLabel="Playback position">
                <View style={styles.barTrack}>
                  <View style={[styles.barFill, { width: `${progress * 100}%` }]} />
                </View>
              </View>
            </View>
          </View>
        ) : (
          <Text style={styles.empty}>Nothing playing</Text>
        )}
      </View>
    </ArtworkVisibilityProvider>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    root: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      backgroundColor: c.bg,
    },
    artWrap: {
      ...StyleSheet.absoluteFill,
    },
    art: {
      ...StyleSheet.absoluteFill,
    },
    scrim: {
      ...StyleSheet.absoluteFill,
      backgroundColor: c.scrim,
    },
    content: {
      position: 'absolute',
      bottom: spacing.md,
      left: spacing.md,
      right: spacing.md,
      paddingHorizontal: spacing.xl,
      paddingTop: spacing.xl,
      paddingBottom: spacing.xxl,
      gap: spacing.sm,
      backgroundColor: c.surface3,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    title: {
      ...type.displayLg,
      color: c.text,
      textAlign: 'center',
    },
    artist: {
      ...type.body,
      color: c.textSecondary,
      textAlign: 'center',
    },
    controls: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.lg,
      marginTop: spacing.lg,
    },
    iconButton: {
      width: control.touch,
      height: control.touch,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.pill,
      backgroundColor: c.glass,
    },
    playButton: {
      width: 68,
      height: 68,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.pill,
      backgroundColor: c.accent,
    },
    times: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      width: '100%',
      paddingHorizontal: spacing.xl,
      marginTop: spacing.sm,
    },
    time: {
      ...type.timecode,
      color: c.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    bar: {
      width: '100%',
      paddingHorizontal: spacing.xl,
      marginTop: spacing.md,
    },
    barTrack: {
      height: 4,
      borderRadius: 2,
      backgroundColor: c.hairlineSoft,
      overflow: 'hidden',
    },
    barFill: {
      height: '100%',
      borderRadius: 2,
      backgroundColor: c.accent,
    },
    empty: {
      ...type.body,
      color: c.textSecondary,
    },
  });
