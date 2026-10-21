import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { colors, fonts, motion, radius, spacing, type } from '@/constants/tokens';
import { usePlayStats } from '@/state/play-stats';

function formatMinutes(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}

/** Listening stats: totals, top artists and top tracks summary. */
export default function StatsScreen() {
  const { topTracks, counts, distinctTracks, totalPlays } = usePlayStats();

  const byArtist = new Map<string, { plays: number; tracks: number }>();
  for (const track of topTracks) {
    const plays = counts[track.id] ?? 0;
    const entry = byArtist.get(track.artist) ?? { plays: 0, tracks: 0 };
    entry.plays += plays;
    entry.tracks += 1;
    byArtist.set(track.artist, entry);
  }
  const topArtists = [...byArtist.entries()]
    .sort((a, b) => b[1].plays - a[1].plays)
    .slice(0, 10);
  const maxArtistPlays = topArtists[0]?.[1].plays ?? 1;

  const listenedSeconds = topTracks.reduce(
    (sum, track) => sum + (track.duration || 0) * (counts[track.id] ?? 0),
    0,
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Listening stats" backLabel="Back" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.grid}>
          <Animated.View entering={FadeInDown.duration(motion.entrance)} style={styles.stat}>
            <CountUp value={totalPlays} format={(value) => String(value)} style={styles.statValue} />
            <Text style={styles.statLabel}>Plays</Text>
          </Animated.View>
          <Animated.View
            entering={FadeInDown.duration(motion.entrance).delay(motion.stagger)}
            style={styles.stat}>
            <CountUp
              value={distinctTracks}
              format={(value) => String(value)}
              style={styles.statValue}
            />
            <Text style={styles.statLabel}>Songs</Text>
          </Animated.View>
          <Animated.View
            entering={FadeInDown.duration(motion.entrance).delay(motion.stagger * 2)}
            style={styles.stat}>
            <CountUp
              value={listenedSeconds}
              format={formatMinutes}
              style={styles.statValue}
            />
            <Text style={styles.statLabel}>Top-50 time</Text>
          </Animated.View>
        </View>

        <Text style={styles.heading}>Top artists</Text>
        {topArtists.length === 0 ? (
          <EmptyBlock
            icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
            title="No stats yet"
            body="Play a few songs and your listening stats will build up here."
          />
        ) : (
          topArtists.map(([artist, info], index) => (
            <Animated.View
              key={artist}
              entering={FadeInDown.duration(motion.entrance).delay(index * motion.stagger)}>
              <PressableScale
                onPress={() => router.push({ pathname: '/artist', params: { name: artist } })}
                hitSlop={10}
                style={styles.row}
                accessibilityRole="button"
                accessibilityLabel={`Open ${artist}`}>
                <Text style={styles.rank}>{index + 1}</Text>
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={styles.rowTitle}>
                    {artist}
                  </Text>
                  <Text style={styles.rowSub}>
                    {info.plays} plays · {info.tracks} tracks
                  </Text>
                  <ArtistBar ratio={info.plays / maxArtistPlays} />
                </View>
              </PressableScale>
            </Animated.View>
          ))
        )}

        {topTracks.length > 0 && (
          <PressableScale
            onPress={() => router.push({ pathname: '/playlist', params: { kind: 'top50', title: 'Your Top 50' } })}
            hitSlop={10}
            style={styles.cta}
            accessibilityRole="button"
            accessibilityLabel="Open your Top 50">
            <Text style={styles.ctaLabel}>Open Your Top 50</Text>
          </PressableScale>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function CountUp({
  value,
  format,
  style,
}: {
  value: number;
  format: (value: number) => string;
  style?: StyleProp<TextStyle>;
}) {
  const [display, setDisplay] = useState(0);
  const progress = useSharedValue(0);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    progress.value = reduceMotion
      ? value
      : withTiming(value, { duration: motion.wow, easing: Easing.out(Easing.cubic) });
    // progress is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduceMotion]);

  useAnimatedReaction(
    () => progress.value,
    (current, previous) => {
      if (current === previous) return;
      runOnJS(setDisplay)(Math.round(current));
    },
  );

  return <Text style={style}>{format(display)}</Text>;
}

function ArtistBar({ ratio }: { ratio: number }) {
  const fill = useSharedValue(0);
  const reduceMotion = useReducedMotion();
  const target = Math.min(Math.max(ratio, 0), 1);

  useEffect(() => {
    fill.value = reduceMotion
      ? target
      : withTiming(target, { duration: motion.wow, easing: Easing.out(Easing.cubic) });
    // fill is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, reduceMotion]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${fill.value * 100}%`,
  }));

  return (
    <View style={styles.barTrack}>
      <Animated.View style={[styles.barFill, fillStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  grid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  stat: {
    flex: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    paddingVertical: spacing.lg,
    alignItems: 'center',
    gap: 2,
  },
  statValue: {
    ...type.display,
    color: colors.text,
  },
  statLabel: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  heading: {
    ...type.display,
    color: colors.text,
    marginTop: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  rank: {
    ...type.display,
    color: colors.accent,
    minWidth: 28,
    textAlign: 'center',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
  },
  rowSub: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  barTrack: {
    height: 3,
    marginTop: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.glass,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  cta: {
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  ctaLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accentInk,
  },
});
