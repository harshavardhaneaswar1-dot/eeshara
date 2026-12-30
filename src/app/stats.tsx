import { RouteErrorFallback } from '@/components/route-error-fallback';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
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

import type { Track } from '@/api/types';
import { ArtworkVisibilityProvider, useVisibleArtwork } from '@/components/artwork-visibility';
import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { Button, Chip } from '@/components/ui';
import { motion, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { usePlayerActions } from '@/state/player';
import {
  usePlayStats,
  usePlayStatsRange,
  type StatsRange,
} from '@/state/play-stats';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { rowArtwork } from '@/utils/thumb-artwork';
import {
  distinctArtistCount,
  formatListeningTime,
  listeningSeconds as totalListeningSeconds,
  rankTopArtists,
} from '@/utils/stats-summary';

const RANGES: { key: StatsRange; label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'all', label: 'All time' },
];

const TOP_TRACKS_LIMIT = 10;
const formatCount = (value: number) => String(value);

/** Listening stats: totals, top tracks and top artists for a time range. */
export default function StatsScreen() {
  return (
    <ArtworkVisibilityProvider>
      <StatsContent />
    </ArtworkVisibilityProvider>
  );
}

function StatsContent() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const player = usePlayerActions();
  const { topTracks, counts, distinctTracks, totalPlays, statsById } = usePlayStats();
  const [range, setRange] = useState<StatsRange>('all');
  const rangeStats = usePlayStatsRange(range);
  const bottomInset = useMiniPlayerInset();
  const isAll = range === 'all';

  // All-time keeps the pre-range semantics: the ranking comes from the Top 50,
  // so existing numbers don't jump when this screen gains a range control.
  const allTimeTrackRows = useMemo(
    () =>
      topTracks
        .slice(0, TOP_TRACKS_LIMIT)
        .map((track) => ({ track, count: counts[track.id] ?? 0 })),
    [topTracks, counts],
  );
  const allTimeArtists = useMemo(
    () => rankTopArtists(topTracks, counts, TOP_TRACKS_LIMIT),
    [topTracks, counts],
  );
  // All-time totals cover every saved track, not just the capped Top 50, so
  // the hero total matches the Plays and Songs scopes beside it.
  const allTracks = useMemo(
    () => Object.values(statsById).map((stat) => stat.track),
    [statsById],
  );
  const allTimeListenedSeconds = useMemo(
    () => totalListeningSeconds(allTracks, counts),
    [allTracks, counts],
  );
  const allTimeArtistCount = useMemo(() => distinctArtistCount(allTracks), [allTracks]);

  const trackRows = isAll ? allTimeTrackRows : rangeStats.topTracks;
  const artistRows = isAll ? allTimeArtists : rangeStats.topArtists;
  const maxArtistPlays = artistRows[0]?.plays ?? 1;
  const hasPlays = trackRows.length > 0;

  const summary = isAll
    ? {
        listenedSeconds: allTimeListenedSeconds,
        plays: totalPlays,
        songs: distinctTracks,
        artists: allTimeArtistCount,
        overline: 'TOTAL TIME',
        hint: 'across all your saved plays',
      }
    : {
        listenedSeconds: rangeStats.listenedSeconds,
        plays: rangeStats.totalPlays,
        songs: rangeStats.distinctTracks,
        artists: rangeStats.distinctArtists,
        overline: 'LISTENING TIME',
        hint: range === 'week' ? 'in the last 7 days' : 'in the last 30 days',
      };

  // The visible ranking doubles as the queue: tapping rank 4 starts there and
  // keeps the songs above it reachable with Previous.
  const trackQueue = useMemo(() => trackRows.map((row) => row.track), [trackRows]);
  const playTrackAt = useCallback(
    (index: number) => {
      player.playFromList(trackQueue, index);
    },
    [player, trackQueue],
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Listening stats" subtitle="Your rotation" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.rangeRow}>
          {RANGES.map((option) => (
            <Chip
              key={option.key}
              label={option.label}
              selected={range === option.key}
              onPress={() => setRange(option.key)}
            />
          ))}
        </View>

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
          <Text style={styles.heroOverline}>{summary.overline}</Text>
          <CountUp
            value={summary.listenedSeconds}
            format={formatListeningTime}
            style={styles.heroValue}
          />
          <Text style={styles.heroHint}>{summary.hint}</Text>

          <View style={styles.heroStats}>
            <View style={styles.heroStat}>
              <CountUp
                value={summary.plays}
                format={formatCount}
                style={styles.heroStatValue}
              />
              <Text style={styles.heroStatLabel}>Plays</Text>
            </View>
            <View style={styles.heroStatDivider} />
            <View style={styles.heroStat}>
              <CountUp
                value={summary.songs}
                format={formatCount}
                style={styles.heroStatValue}
              />
              <Text style={styles.heroStatLabel}>Songs</Text>
            </View>
            <View style={styles.heroStatDivider} />
            <View style={styles.heroStat}>
              <CountUp
                value={summary.artists}
                format={formatCount}
                style={styles.heroStatValue}
              />
              <Text style={styles.heroStatLabel}>Artists</Text>
            </View>
          </View>
        </Animated.View>

        {!hasPlays ? (
          <EmptyBlock
            icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
            title={emptyTitle(range)}
            body={emptyBody(range)}
            actionLabel={!isAll && totalPlays > 0 ? 'Show all time' : undefined}
            onAction={!isAll && totalPlays > 0 ? () => setRange('all') : undefined}
          />
        ) : (
          <>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Top tracks
              </Text>
              <Text style={styles.sectionCount}>{trackRows.length}</Text>
            </View>

            <View style={styles.rowList}>
              {trackRows.map(({ track, count }, index) => (
                <Animated.View
                  key={track.id}
                  entering={FadeInDown.duration(motion.entrance).delay(
                    index * motion.stagger,
                  )}>
                  <TopTrackRow
                    track={track}
                    count={count}
                    index={index}
                    onPress={playTrackAt}
                  />
                </Animated.View>
              ))}
            </View>

            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Top artists
              </Text>
              {artistRows.length > 0 ? (
                <Text style={styles.sectionCount}>{artistRows.length}</Text>
              ) : null}
            </View>

            <View style={styles.rowList}>
              {artistRows.map(({ artist, plays, tracks }, index) => (
                <Animated.View
                  key={artist}
                  entering={FadeInDown.duration(motion.entrance).delay(
                    index * motion.stagger,
                  )}>
                  <PressableScale
                    onPress={() =>
                      router.push({ pathname: '/artist', params: { name: artist } })
                    }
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
              ))}
            </View>

            {isAll && topTracks.length > 0 ? (
              <Button
                label="Open Your Top 50"
                size="lg"
                onPress={() =>
                  router.push({
                    pathname: '/playlist',
                    params: { kind: 'top50', title: 'Your Top 50' },
                  })
                }
                style={styles.cta}
              />
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function emptyTitle(range: StatsRange): string {
  if (range === 'week') return 'No plays this week';
  if (range === 'month') return 'No plays this month';
  return 'No stats yet';
}

function emptyBody(range: StatsRange): string {
  if (range === 'week') {
    return 'Nothing in the last 7 days. Play a few songs and return here — your full history is under All time.';
  }
  if (range === 'month') {
    return 'Nothing in the last 30 days. Play a few songs and return here — your full history is under All time.';
  }
  return 'Play a few songs and your listening stats will build up here.';
}

type TopTrackRowProps = {
  track: Track;
  count: number;
  index: number;
  onPress: (index: number) => void;
};

const TopTrackRow = memo(function TopTrackRow({
  track,
  count,
  index,
  onPress,
}: TopTrackRowProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const artwork = useMemo(
    () => (track.artwork ? rowArtwork(track.artwork) : undefined),
    [track.artwork],
  );
  const visibleArtwork = useVisibleArtwork(artwork);
  const rank = index + 1;

  return (
    <PressableScale
      onPress={() => onPress(index)}
      style={styles.trackRow}
      accessibilityRole="button"
      accessibilityLabel={`Play ${track.title} by ${track.artist}, ${count} ${
        count === 1 ? 'play' : 'plays'
      }`}>
      <Text style={[styles.rank, index < 3 && styles.rankTop]}>
        {String(rank).padStart(2, '0')}
      </Text>
      {visibleArtwork ? (
        <Image
          source={{ uri: visibleArtwork }}
          style={styles.trackArt}
          contentFit="cover"
          transition={150}
          cachePolicy="disk"
          recyclingKey={track.id}
        />
      ) : (
        <View style={[styles.trackArt, styles.trackArtFallback]}>
          <SymbolView
            name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
            size={18}
            tintColor={tc.textSecondary}
          />
        </View>
      )}
      <View style={styles.trackText}>
        <Text numberOfLines={1} style={styles.trackTitle}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={styles.trackArtist}>
          {track.artist}
        </Text>
      </View>
      <View style={styles.trackCount}>
        <Text style={styles.trackCountValue}>{count}</Text>
        <Text style={styles.trackCountLabel}>{count === 1 ? 'play' : 'plays'}</Text>
      </View>
    </PressableScale>
  );
});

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

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: c.bg,
    },
    content: {
      padding: spacing.lg,
      gap: spacing.md,
      paddingBottom: spacing.xxl,
    },
    rangeRow: {
      flexDirection: 'row',
      gap: spacing.sm,
      marginBottom: spacing.xs,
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
    rowList: {
      gap: spacing.sm,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: 68,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: c.surface1,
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
    trackRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: 64,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md2,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    trackArt: {
      width: 44,
      height: 44,
      borderRadius: radius.sm,
      backgroundColor: c.surface1,
    },
    trackArtFallback: {
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: c.hairline,
    },
    trackText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    trackTitle: {
      ...type.bodySemiBold,
      color: c.text,
    },
    trackArtist: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    trackCount: {
      alignItems: 'flex-end',
      minWidth: 36,
    },
    trackCountValue: {
      ...type.timecode,
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    trackCountLabel: {
      ...type.micro,
      color: c.textSecondary,
    },
    cta: {
      marginTop: spacing.sm,
    },
  });


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="stats" />;
}
