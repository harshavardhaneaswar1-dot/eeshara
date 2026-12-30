import { RouteErrorFallback } from '@/components/route-error-fallback';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { chartToCard, getCharts, type ChartRef, type MediaCard } from '@/api/jiosaavn';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { MediaSquareCard } from '@/components/home/cards';
import { EmptyBlock } from '@/components/home/empty-block';
import { SkeletonGrid } from '@/components/home/skeleton-shelf';
import { ScreenHeader } from '@/components/screen-header';
import { motion, radius, spacing, type } from '@/constants/tokens';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';
import { useArtworkReporter } from '@/utils/visible-artwork';

type Status = 'loading' | 'ready' | 'error';

type ChartsState = {
  key: string;
  charts: ChartRef[];
  error: string | null;
};

export default function ChartsScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const enter = reduceMotion ? undefined : FadeIn.duration(motion.standard);
  useClearImagesOnBlur();
  const bottomInset = useMiniPlayerInset();
  const chartArt = useArtworkReporter<ChartRef>((item) => chartToCard(item).artwork);
  const [state, setState] = useState<ChartsState>({ key: '', charts: [], error: null });
  const [retryToken, setRetryToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // The card takes an explicit width instead of flexing, so the grid measures
  // its own frame once and fills both columns edge to edge.
  const [cardWidth, setCardWidth] = useState(0);
  const key = `${retryToken}`;
  const seqRef = useRef(0);

  // Reused by the initial load and by pull-to-refresh. Both write against the
  // current `key`, so a refresh updates the mounted grid in place instead of
  // remounting the skeleton — which is what lets the native spinner show.
  const runFetch = useCallback(
    (force: boolean) => {
      const seq = ++seqRef.current;
      return getCharts(force)
        .then((items) => {
          if (seq === seqRef.current) setState({ key, charts: items, error: null });
        })
        .catch((err: unknown) => {
          if (seq === seqRef.current) {
            setState({
              key,
              charts: [],
              error: err instanceof Error ? err.message : 'Could not load charts.',
            });
          }
        });
    },
    [key],
  );

  useEffect(() => {
    void runFetch(retryToken > 0);
  }, [runFetch, retryToken]);

  const refresh = useCallback(() => {
    haptics.light();
    setRefreshing(true);
    void runFetch(true).finally(() => setRefreshing(false));
  }, [runFetch]);

  const resolved = state.key === key;
  const status: Status = resolved ? (state.error ? 'error' : 'ready') : 'loading';
  const charts = resolved && !state.error ? state.charts : [];

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/home');
  }, []);

  const openChart = useCallback((item: MediaCard) => {
    router.push({
      pathname: '/playlist',
      params: { id: item.id, title: item.title, subtitle: item.subtitle, artwork: item.artwork },
    });
  }, []);

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScreenHeader
          title="Top charts"
          subtitle="What's moving right now"
          backLabel="Back to home"
          onBack={close}
        />

        {status === 'loading' && (
          <Animated.View key="loading" style={styles.fill} entering={enter}>
            <View style={styles.loadingContent}>
              <SkeletonGrid count={6} />
            </View>
          </Animated.View>
        )}

        {status === 'error' && (
          <Animated.View key="error" style={styles.fill} entering={enter}>
            <View style={styles.centered}>
              <View style={styles.emptyWrap}>
                <EmptyBlock
                  tone="danger"
                  icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
                  title="Charts unavailable"
                  body={state.error ?? 'Something went wrong.'}
                  actionLabel="Try again"
                  onAction={() => setRetryToken((token) => token + 1)}
                />
              </View>
            </View>
          </Animated.View>
        )}

        {status === 'ready' && (
          <Animated.View key="ready" style={styles.fill} entering={enter}>
            <FlatList
              data={charts}
              keyExtractor={(item) => item.id}
              numColumns={2}
              columnWrapperStyle={styles.column}
              contentContainerStyle={[
                styles.gridContent,
                { paddingBottom: spacing.xxl + bottomInset },
                charts.length === 0 && styles.gridContentEmpty,
              ]}
              showsVerticalScrollIndicator={false}
              removeClippedSubviews
              viewabilityConfig={chartArt.viewabilityConfig}
              onViewableItemsChanged={chartArt.onViewableItemsChanged}
              ListHeaderComponent={
                charts.length > 0 ? (
                  <View style={styles.listHeaderWrap}>
                    <View style={styles.intro}>
                      <View style={styles.introIcon}>
                        <SymbolView
                          name={{ ios: 'chart.line.uptrend.xyaxis', android: 'trending_up', web: 'trending_up' }}
                          size={18}
                          tintColor={tc.accent}
                        />
                      </View>
                      <View style={styles.introText}>
                        <Text style={styles.introTitle}>What&apos;s moving</Text>
                        <Text style={styles.introBody}>
                          JioSaavn&apos;s current charts. Open one to see its songs, or pull down to
                          refresh.
                        </Text>
                      </View>
                    </View>
                    <View style={styles.listHeader}>
                      <Text style={styles.listTitle} accessibilityRole="header">
                        Trending now
                      </Text>
                      <Text style={styles.listCount}>
                        {charts.length} {charts.length === 1 ? 'chart' : 'charts'}
                      </Text>
                    </View>
                  </View>
                ) : undefined
              }
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={refresh}
                  tintColor={tc.accent}
                  colors={[tc.accent]}
                />
              }
              renderItem={({ item }: ListRenderItemInfo<ChartRef>) => {
                const card: MediaCard = chartToCard(item);
                return (
                  <MediaSquareCard
                    item={card}
                    width={cardWidth || undefined}
                    onPress={() => openChart(card)}
                  />
                );
              }}
              onLayout={(event) => {
                // onLayout measures the list's own frame; the grid is inset by
                // gridContent's horizontal padding, so both gutters and the
                // column gap come off before halving for two columns.
                const width =
                  event.nativeEvent.layout.width - spacing.lg * 2 - spacing.md;
                const next = Math.max(Math.floor(width / 2), 120);
                if (Math.abs(next - cardWidth) > 1) setCardWidth(next);
              }}
              ListEmptyComponent={
                <View style={styles.emptyWrap}>
                  <EmptyBlock
                    icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
                    title="No charts yet"
                    body="Charts haven't loaded for your region."
                    actionLabel="Try again"
                    onAction={() => setRetryToken((token) => token + 1)}
                  />
                </View>
              }
            />
          </Animated.View>
        )}
      </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  fill: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
  },
  emptyWrap: {
    width: '100%',
    maxWidth: 420,
  },
  loadingContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  listHeaderWrap: {
    gap: spacing.md,
    marginBottom: spacing.xs,
  },
  intro: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md2,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  introIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  introText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  introTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  introBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
  },
  listTitle: {
    ...type.heading,
    color: c.text,
  },
  listCount: {
    ...type.caption,
    color: c.textSecondary,
  },
  gridContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  gridContentEmpty: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingTop: spacing.sm,
  },
  column: {
    gap: spacing.md,
    justifyContent: 'space-between',
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="charts" />;
}
