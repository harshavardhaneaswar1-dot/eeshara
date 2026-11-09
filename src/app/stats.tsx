import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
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
import { Button } from '@/components/ui';
import { motion, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { usePlayStats } from '@/state/play-stats';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import {
  distinctArtistCount,
  formatListeningTime,
  listeningSeconds as totalListeningSeconds,
  rankTopArtists,
} from '@/utils/stats-summary';

/** Listening stats: totals, top artists and top tracks summary. */
export default function StatsScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { topTracks, counts, distinctTracks, totalPlays } = usePlayStats();
  const bottomInset = useMiniPlayerInset();

  const topArtists = rankTopArtists(topTracks, counts, 10);
  const artistCount = distinctArtistCount(topTracks);
  const maxArtistPlays = topArtists[0]?.plays ?? 1;
  const listenedSeconds = totalListeningSeconds(topTracks, counts);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Listening stats" subtitle="Your rotation" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}>
        {/* Hero: the total is the story. One gradient panel, two supporting
            numbers, no third competing card. */}
        <Animated.View entering={FadeInDown.duration(motion.entrance)} style={styles.hero}>
          <LinearGradient
            colors={[tc.ambientViolet, tc.fade.violet]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.heroSeam} />
          <Text style={styles.heroOverline}>TOTAL TIME</Text>
          <CountUp
            value={listenedSeconds}
            format={formatListeningTime}
            style={styles.heroValue}
          />
          <Text style={styles.heroHint}>in your top 50</Text>

          <View style={styles.heroStats}>
            <View style={styles.heroStat}>
              <CountUp value={totalPlays} format={(value) => String(value)} style={styles.heroStatValue} />
              <Text style={styles.heroStatLabel}>Plays</Text>
            </View>
            <View style={styles.heroStatDivider} />
            <View style={styles.heroStat}>
              <CountUp
                value={distinctTracks}
                format={(value) => String(value)}
                style={styles.heroStatValue}
              />
              <Text style={styles.heroStatLabel}>Songs</Text>
            </View>
            <View style={styles.heroStatDivider} />
            <View style={styles.heroStat}>
              <Text style={styles.heroStatValue}>{artistCount}</Text>
              <Text style={styles.heroStatLabel}>Artists</Text>
            </View>
          </View>
        </Animated.View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            Top artists
          </Text>
          {topArtists.length > 0 ? (
            <Text style={styles.sectionCount}>{topArtists.length}</Text>
          ) : null}
        </View>

        {topArtists.length === 0 ? (
          <EmptyBlock
            icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
            title="No stats yet"
            body="Play a few songs and your listening stats will build up here."
          />
        ) : (
          topArtists.map(({ artist, plays, tracks }, index) => (
            <Animated.View
              key={artist}
              entering={FadeInDown.duration(motion.entrance).delay(index * motion.stagger)}>
              <PressableScale
                onPress={() => router.push({ pathname: '/artist', params: { name: artist } })}
                hitSlop={10}
                style={styles.row}
                accessibilityRole="button"
                accessibilityLabel={`Open ${artist}, rank ${index + 1}, ${plays} plays`}>
                <Text style={[styles.rank, index < 3 && styles.rankTop]}>
                  {String(index + 1).padStart(2, '0')}
                </Text>
                <View style={styles.rowText}>
                  <View style={styles.rowTop}>
                    <Text numberOfLines={1} style={styles.rowTitle}>
                      {artist}
                    </Text>
                    <Text style={styles.rowPlays}>{plays}</Text>
                  </View>
                  <Text style={styles.rowSub}>
                    {tracks} {tracks === 1 ? 'track' : 'tracks'}
                  </Text>
                  <ArtistBar ratio={plays / maxArtistPlays} />
                </View>
                <SymbolView
                  name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                  size={16}
                  tintColor={tc.textSecondary}
                />
              </PressableScale>
            </Animated.View>
          ))
        )}

        {topTracks.length > 0 && (
          <Button
            label="Open Your Top 50"
            size="lg"
            onPress={() =>
              router.push({ pathname: '/playlist', params: { kind: 'top50', title: 'Your Top 50' } })
            }
            style={styles.cta}
          />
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
  const styles = useThemedStyles(stylesFactory);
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

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  hero: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.accentBorder,
    padding: spacing.xl,
    overflow: 'hidden',
  },
  heroSeam: {
    position: 'absolute',
    top: 0,
    left: spacing.xl,
    right: spacing.xl,
    height: 1.5,
    borderBottomLeftRadius: radius.pill,
    borderBottomRightRadius: radius.pill,
    backgroundColor: c.accentLine,
  },
  heroOverline: {
    ...type.overline,
    color: c.accent,
    letterSpacing: 1.6,
  },
  heroValue: {
    ...type.hero,
    color: c.text,
    marginTop: spacing.sm,
  },
  heroHint: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: -spacing.xs,
  },
  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xl,
    paddingTop: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.hairlineSoft,
  },
  heroStat: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  heroStatDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    backgroundColor: c.hairlineSoft,
  },
  heroStatValue: {
    ...type.title,
    color: c.text,
    fontVariant: ['tabular-nums'],
  },
  heroStatLabel: {
    ...type.caption,
    color: c.textSecondary,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  sectionTitle: {
    ...type.heading,
    color: c.text,
  },
  sectionCount: {
    ...type.caption,
    color: c.textSecondary,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md2,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  rank: {
    ...type.timecode,
    color: c.textSecondary,
    minWidth: 22,
    fontVariant: ['tabular-nums'],
  },
  rankTop: {
    color: c.accent,
    ...type.bodyBold,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowTitle: {
    ...type.bodySemiBold,
    flex: 1,
    color: c.text,
  },
  rowPlays: {
    ...type.timecode,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  rowSub: {
    ...type.caption,
    color: c.textSecondary,
  },
  barTrack: {
    height: 4,
    marginTop: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.glassWeak,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  cta: {
    marginTop: spacing.sm,
  },
});
