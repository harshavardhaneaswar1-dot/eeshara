import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Track } from '@/api/types';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { EmptyBlock } from '@/components/home/empty-block';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { ScreenHeader } from '@/components/screen-header';
import { TrackRow } from '@/components/track-row';
import { colors, motion, spacing, type } from '@/constants/tokens';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { runSearch } from '@/hooks/use-track-search';
import { usePlayerActions } from '@/state/player';
import { useArtworkReporter } from '@/utils/visible-artwork';

function str(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Artist detail: top tracks for one artist name, playable as a list. */
export default function ArtistScreen() {
  const params = useLocalSearchParams<{ name?: string }>();
  const name = str(params.name) ?? 'Unknown artist';
  const player = usePlayerActions();
  useClearImagesOnBlur();
  const trackArt = useArtworkReporter<Track>((item) => item.artwork);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);

  useEffect(() => {
    let cancelled = false;
    runSearch(name, 'combine')
      .then((result) => {
        if (!cancelled) {
          setTracks(result.tracks.slice(0, 40));
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setTracks([]);
          setError(err instanceof Error ? err.message : 'Could not load this artist.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [name]);

  const playAt = (list: Track[], index: number) => {
    if (list.length === 0) return;
    player.playFromList(list, index);
  };

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScreenHeader title={name} subtitle="Artist" />
      {tracks === null ? (
        <Animated.View key="loading" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <View style={styles.centered}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={styles.centeredText}>Loading tracks…</Text>
          </View>
        </Animated.View>
      ) : error ? (
        <Animated.View key="error" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <View style={styles.centered}>
            <EmptyBlock
              tone="danger"
              icon={{ ios: 'exclamationmark.triangle', android: 'error_outline', web: 'error_outline' }}
              title="Couldn't load artist"
              body={error}
            />
          </View>
        </Animated.View>
      ) : (
        <Animated.View key="ready" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <FlatList
            data={tracks}
            keyExtractor={(item, index) => `${item.id}-${index}`}
            renderItem={({ item, index }: ListRenderItemInfo<Track>) => (
              <TrackRow
                track={item}
                onPress={() => playAt(tracks, index)}
              />
            )}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            initialNumToRender={12}
            windowSize={5}
            viewabilityConfig={trackArt.viewabilityConfig}
            onViewableItemsChanged={trackArt.onViewableItemsChanged}
            ListEmptyComponent={
              <EmptyBlock
                icon={{ ios: 'person.fill', android: 'person', web: 'person' }}
                title="No tracks found"
                body={`Nothing found for “${name}”.`}
              />
            }
          />
        </Animated.View>
      )}
      <PlaylistPickerSheet
        track={pickerTrack}
        visible={pickerTrack !== null}
        onClose={() => setPickerTrack(null)}
      />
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
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
});
