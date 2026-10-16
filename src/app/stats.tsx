import { router } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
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

  const listenedSeconds = topTracks.reduce(
    (sum, track) => sum + (track.duration || 0) * (counts[track.id] ?? 0),
    0,
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Listening stats" backLabel="Back" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.grid}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{totalPlays}</Text>
            <Text style={styles.statLabel}>Plays</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{distinctTracks}</Text>
            <Text style={styles.statLabel}>Songs</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{formatMinutes(listenedSeconds)}</Text>
            <Text style={styles.statLabel}>Top-50 time</Text>
          </View>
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
            <PressableScale
              key={artist}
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
              </View>
            </PressableScale>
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
