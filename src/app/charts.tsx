import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View, type ListRenderItemInfo } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { chartToCard, getCharts, type ChartRef, type MediaCard } from '@/api/jiosaavn';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { MediaSquareCard } from '@/components/home/cards';
import { EmptyBlock } from '@/components/home/empty-block';
import { SkeletonGrid } from '@/components/home/skeleton-shelf';
import { ScreenHeader } from '@/components/screen-header';
import { colors, motion, spacing, type } from '@/constants/tokens';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { haptics } from '@/utils/haptics';
import { useArtworkReporter } from '@/utils/visible-artwork';

type Status = 'loading' | 'ready' | 'error';

type ChartsState = {
  key: string;
  charts: ChartRef[];
  error: string | null;
};

export default function ChartsScreen() {
  useClearImagesOnBlur();
  const chartArt = useArtworkReporter<ChartRef>((item) => chartToCard(item).artwork);
  const [state, setState] = useState<ChartsState>({ key: '', charts: [], error: null });
  const [retryToken, setRetryToken] = useState(0);
  const key = `${retryToken}`;
  const seqRef = useRef(0);

  useEffect(() => {
    const seq = ++seqRef.current;
    let cancelled = false;
    getCharts(retryToken > 0)
      .then((items) => {
        if (!cancelled && seq === seqRef.current) setState({ key, charts: items, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled && seq === seqRef.current) {
          setState({ key, charts: [], error: err instanceof Error ? err.message : 'Could not load charts.' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [retryToken, key]);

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
        <ScreenHeader title="Top charts" backLabel="Back to home" onBack={close} />

      {status === 'loading' && (
        <Animated.View key="loading" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <View style={styles.scrollContent}>
            <SkeletonGrid count={6} />
          </View>
        </Animated.View>
      )}

      {status === 'error' && (
        <Animated.View key="error" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <View style={styles.centered}>
            <EmptyBlock
              tone="danger"
              icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
              title="Charts unavailable"
              body={state.error ?? 'Something went wrong.'}
              actionLabel="Try again"
              onAction={() => setRetryToken((token) => token + 1)}
            />
          </View>
        </Animated.View>
      )}

      {status === 'ready' && (
        <Animated.View key="ready" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <FlatList
            data={charts}
            keyExtractor={(item) => item.id}
            numColumns={2}
            columnWrapperStyle={styles.column}
            contentContainerStyle={styles.gridContent}
            showsVerticalScrollIndicator={false}
            viewabilityConfig={chartArt.viewabilityConfig}
            onViewableItemsChanged={chartArt.onViewableItemsChanged}
            refreshControl={
              <RefreshControl
                refreshing={false}
                onRefresh={() => {
                  haptics.light();
                  setRetryToken((t) => t + 1);
                }}
                tintColor={colors.accent}
                colors={[colors.accent]}
              />
            }
            renderItem={({ item }: ListRenderItemInfo<ChartRef>) => {
              const card: MediaCard = chartToCard(item);
              return <MediaSquareCard item={card} onPress={() => openChart(card)} />;
            }}
            ListEmptyComponent={
              <EmptyBlock
                icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
                title="No charts yet"
                body="Charts haven't loaded for your region."
                actionLabel="Try again"
                onAction={() => setRetryToken((token) => token + 1)}
              />
            }
          />
        </Animated.View>
      )}
      </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  fill: {
    flex: 1,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  centeredText: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  gridContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  column: {
    gap: spacing.md,
    justifyContent: 'space-between',
  },
});
