import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { getAllTrendingSongs } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { SkeletonRows } from '@/components/home/skeleton-shelf';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { TrackRow } from '@/components/track-row';
import { useToast } from '@/components/toast';
import {
  colors,
  control,
  fonts,
  layout,
  motion,
  radius,
  spacing,
  type,
} from '@/constants/tokens';
import { useTrackSearch, type SearchSource } from '@/hooks/use-track-search';
import { usePlayerActions } from '@/state/player';
import { useArtworkReporter } from '@/utils/visible-artwork';

const SOURCE_OPTIONS: { key: SearchSource; label: string; hint: string }[] = [
  { key: 'combine', label: 'Combine', hint: 'Mixes JioSaavn + YouTube, alternating top hits' },
  { key: 'jiosaavn', label: 'JioSaavn', hint: 'High-quality audio, ranked by language' },
  { key: 'youtube', label: 'YouTube', hint: 'Largest catalog, ranked by views' },
];

export function SearchTab() {
  const [searchFocused, setSearchFocused] = useState(false);
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);
  const [trendingTerms, setTrendingTerms] = useState<string[]>([]);
  const inputRef = useRef<TextInput>(null);
  const focusedOnce = useRef(false);

  const search = useTrackSearch();
  const player = usePlayerActions();
  const toast = useToast();
  const searchArt = useArtworkReporter<Track>((item) => item.artwork);

  const { addToQueue: queueTrack, playNext } = player;
  const handlePlayNext = useCallback(
    (target: Track) => {
      toast(playNext(target) ? 'Playing next' : 'Already in queue');
    },
    [playNext, toast],
  );
  const handleAddToQueue = useCallback(
    (target: Track) => {
      toast(queueTrack(target) ? 'Added to queue' : 'Already in queue');
    },
    [queueTrack, toast],
  );

  // Native tabs mount every route eagerly, so the field may not steal focus at
  // launch. Raise the keyboard only when the user first lands on Search.
  useFocusEffect(
    useCallback(() => {
      const timer = focusedOnce.current
        ? null
        : setTimeout(() => {
            focusedOnce.current = true;
            inputRef.current?.focus();
          }, 250);
      return () => {
        if (timer) clearTimeout(timer);
        Keyboard.dismiss();
      };
    }, []),
  );

  // Trending chips for the empty search state — module-cached, so this costs
  // nothing when Home has already warmed the feed.
  useEffect(() => {
    let cancelled = false;
    getAllTrendingSongs()
      .then((songs) => {
        if (cancelled) return;
        const terms: string[] = [];
        for (const song of songs) {
          const term = song.title && song.title.length <= 32 ? song.title : null;
          if (term && !terms.includes(term)) terms.push(term);
          if (terms.length >= 6) break;
        }
        setTrendingTerms(terms);
      })
      .catch(() => {
        // trending chips are decorative
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Picking a saved entry or a suggestion chip is the explicit act that runs
  // the search — it fills the box and submits it in one tap.
  const handleSearchPick = (term: string) => {
    search.submit(term);
  };

  const renderResults = () => {
    if (search.status === 'idle') {
      if (search.history.length === 0) {
        return (
          <View style={styles.emptyState}>
            <View style={styles.emptyIcon}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={28}
                tintColor={colors.textSecondary}
              />
            </View>
            <Text style={styles.emptyTitle}>Find your next song</Text>
            <Text style={styles.emptyBody}>
              Search for artists, albums, or tracks in any language.
            </Text>
            {trendingTerms.length > 0 && (
              <View style={styles.suggestWrap}>
                <Text style={styles.suggestLabel}>Trending now</Text>
                <View style={styles.suggestRow}>
                  {trendingTerms.map((item) => (
                    <PressableScale
                      key={item}
                      onPress={() => handleSearchPick(item)}
                      style={styles.suggestChip}
                      accessibilityRole="button"
                      accessibilityLabel={`Search ${item}`}>
                      <Text numberOfLines={1} style={styles.suggestText}>
                        {item}
                      </Text>
                    </PressableScale>
                  ))}
                </View>
              </View>
            )}
          </View>
        );
      }
      return (
        <View style={styles.historyWrap}>
          <View style={styles.historyHeader}>
            <Text style={styles.sectionHeading}>Recent searches</Text>
            <PressableScale
              onPress={search.clearHistory}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Clear search history">
              <Text style={styles.clearLabel}>Clear</Text>
            </PressableScale>
          </View>
          <FlatList
            data={search.history}
            keyExtractor={(item) => item}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.resultsScroll}
            contentContainerStyle={styles.resultsList}
            renderItem={({ item }) => (
              // No `entering` on virtualized rows (see results note).
              <View style={styles.historyRow}>
                <PressableScale
                  onPress={() => handleSearchPick(item)}
                  onLongPress={() => search.removeHistory(item)}
                  style={styles.historyMain}
                  accessibilityRole="button"
                  accessibilityLabel={`Search ${item}`}
                  accessibilityHint="Long press to remove from history">
                  <SymbolView
                    name={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
                    size={18}
                    tintColor={colors.textSecondary}
                  />
                  <Text numberOfLines={1} style={styles.historyText}>
                    {item}
                  </Text>
                </PressableScale>
                <PressableScale
                  onPress={() => search.removeHistory(item)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item} from history`}>
                  <SymbolView
                    name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                    size={18}
                    tintColor={colors.textSecondary}
                  />
                </PressableScale>
              </View>
            )}
          />
        </View>
      );
    }

    if (search.status === 'error') {
      return (
        <View style={styles.emptyState}>
          <View style={styles.emptyIcon}>
            <SymbolView
              name={{
                ios: 'wifi.exclamationmark',
                android: 'signal_wifi_statusbar_connected_no_internet_4',
                web: 'cloud_off',
              }}
              size={28}
              tintColor={colors.textSecondary}
            />
          </View>
          <Text style={styles.emptyTitle}>Search failed</Text>
          <Text style={styles.emptyBody}>{search.error ?? 'Something went wrong.'}</Text>
          <PressableScale
            onPress={search.retry}
            style={styles.retryButton}
            accessibilityRole="button"
            accessibilityLabel="Retry search">
            <Text style={styles.retryLabel}>Try again</Text>
          </PressableScale>
        </View>
      );
    }

    if (search.tracks.length === 0) {
      // Nothing to show for the submitted query: shimmering skeleton rows
      // while it's in flight, the empty state once it lands with zero rows.
      if (search.status === 'loading') {
        return (
          <View style={styles.resultsWrap}>
            <SkeletonRows count={6} />
          </View>
        );
      }
      const suggestions = search.history
        .filter((item) => item.toLowerCase() !== search.query.trim().toLowerCase())
        .slice(0, 3);
      return (
        <View style={styles.emptyState}>
          <View style={styles.emptyIcon}>
            <SymbolView
              name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              size={28}
              tintColor={colors.textSecondary}
            />
          </View>
          <Text style={styles.emptyTitle}>No results</Text>
          <Text style={styles.emptyBody}>
            Nothing found for “{search.query.trim()}”. Try another spelling.
          </Text>
          {suggestions.length > 0 && (
            <View style={styles.suggestWrap}>
              <Text style={styles.suggestLabel}>Try a recent search</Text>
              <View style={styles.suggestRow}>
                {suggestions.map((item) => (
                  <PressableScale
                    key={item}
                    onPress={() => handleSearchPick(item)}
                    style={styles.suggestChip}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${item}`}>
                    <Text numberOfLines={1} style={styles.suggestText}>
                      {item}
                    </Text>
                  </PressableScale>
                ))}
              </View>
            </View>
          )}
        </View>
      );
    }

    return (
      <View style={styles.resultsWrap}>
        <FlatList
          data={search.tracks}
          keyExtractor={(item) => item.id}
          renderItem={({ item }: { item: Track }) => (
            // NOTE: no `entering` animation on these rows — inside a virtualized
            // FlatList, Reanimated layout animations can leave items stuck
            // invisible.
            <TrackRow
              track={item}
              onPress={() => {
                search.recordQuery();
                // Started on its own, so the player builds the reference list
                // behind it instead of queuing every other search hit.
                player.playTrack(item, { withRecommendations: false });
              }}
              onPlayNext={handlePlayNext}
              onAddToQueue={handleAddToQueue}
              onAddToPlaylist={setPickerTrack}
            />
          )}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.resultsScroll}
          contentContainerStyle={styles.resultsList}
          initialNumToRender={10}
          windowSize={5}
          viewabilityConfig={searchArt.viewabilityConfig}
          onViewableItemsChanged={searchArt.onViewableItemsChanged}
          onEndReached={search.loadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            search.loadingMore ? (
              <View style={styles.moreFooter}>
                <ActivityIndicator size="small" color={colors.accent} />
              </View>
            ) : search.moreError ? (
              <PressableScale
                onPress={search.loadMore}
                style={styles.moreFooter}
                accessibilityRole="button"
                accessibilityLabel="Retry loading more results">
                <Text style={styles.moreFooterText} numberOfLines={2}>
                  {search.moreError}
                </Text>
                <Text style={styles.moreFooterAction}>Tap to retry</Text>
              </PressableScale>
            ) : null
          }
        />
      </View>
    );
  };

  const visibleSuggestions = search.suggestions.slice(0, 5);

  return (
    <>
      <TabScreen
        compactHeader
        header={
          <Animated.View style={styles.searchBlock} entering={FadeInDown.duration(motion.entrance)}>
            <View style={[styles.searchField, searchFocused && styles.searchFieldFocused]}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={16}
                tintColor={colors.textSecondary}
              />
              <TextInput
                ref={inputRef}
                style={styles.searchInput}
                value={search.query}
                onChangeText={search.setQuery}
                placeholder="Search songs, albums..."
                placeholderTextColor={colors.textSecondary}
                accessibilityLabel="Search songs and albums"
                returnKeyType="search"
                onSubmitEditing={() => search.submit()}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
              />
              {search.hasPending && (
                <PressableScale
                  onPress={() => search.submit()}
                  hitSlop={10}
                  style={styles.searchGo}
                  accessibilityRole="button"
                  accessibilityLabel={`Search for ${search.query.trim()}`}>
                  <SymbolView
                    name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                    size={15}
                    tintColor={colors.accentInk}
                  />
                </PressableScale>
              )}
              {search.query.length > 0 && (
                <PressableScale
                  onPress={() => search.setQuery('')}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search text">
                  <SymbolView
                    name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                    size={18}
                    tintColor={colors.textSecondary}
                  />
                </PressableScale>
              )}
            </View>
            <View style={styles.sourceRow} accessibilityRole="tablist">
              {SOURCE_OPTIONS.map((option) => {
                const active = search.source === option.key;
                return (
                  <PressableScale
                    key={option.key}
                    onPress={() => search.setSource(option.key)}
                    hitSlop={10}
                    style={[styles.sourcePill, active && styles.sourcePillActive]}
                    accessibilityRole="tab"
                    accessibilityLabel={`Search ${option.label}. ${option.hint}`}
                    accessibilityHint={option.hint}
                    accessibilityState={{ selected: active }}>
                    <Text style={[styles.sourcePillLabel, active && styles.sourcePillLabelActive]}>
                      {option.label}
                    </Text>
                  </PressableScale>
                );
              })}
            </View>
            <Text style={styles.sourceHint}>
              {SOURCE_OPTIONS.find((o) => o.key === search.source)?.hint}
            </Text>
          </Animated.View>
        }>
        <View style={styles.body}>
          {visibleSuggestions.length > 0 && (
            <ScrollView
              style={styles.suggestList}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              accessibilityLabel="Search suggestions">
              {visibleSuggestions.map((item, index) => (
                <Animated.View
                  key={item}
                  entering={FadeInDown.duration(motion.entrance).delay(index * motion.stagger)}>
                  <PressableScale
                    onPress={() => handleSearchPick(item)}
                    style={styles.suggestItem}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${item}`}>
                    <SymbolView
                      name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                      size={15}
                      tintColor={colors.textSecondary}
                    />
                    <Text numberOfLines={1} style={styles.suggestItemText}>
                      {item}
                    </Text>
                  </PressableScale>
                </Animated.View>
              ))}
            </ScrollView>
          )}
          {renderResults()}
        </View>
      </TabScreen>
      <PlaylistPickerSheet
        track={pickerTrack}
        visible={pickerTrack !== null}
        onClose={() => setPickerTrack(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  searchBlock: {
    gap: spacing.sm,
    width: '100%',
  },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: control.md,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  searchFieldFocused: {
    borderColor: colors.accent,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    // 16 also keeps iOS from zooming the field on focus.
    fontSize: 16,
    fontFamily: fonts.body,
    padding: 0,
  },
  // The tappable search button — only rendered while the box holds text that
  // hasn't been searched yet, so it never shows up as a dead control.
  searchGo: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  sourceRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  sourcePill: {
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: radius.pill,
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  sourcePillActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  sourcePillLabel: {
    color: colors.textSecondary,
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
  },
  sourcePillLabelActive: {
    color: colors.accent,
  },
  sourceHint: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  body: {
    flex: 1,
  },
  suggestList: {
    maxHeight: 180,
  },
  suggestItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  suggestItemText: {
    ...type.body,
    color: colors.text,
  },
  historyWrap: {
    flex: 1,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
  },
  sectionHeading: {
    ...type.heading,
    color: colors.text,
  },
  clearLabel: {
    ...type.bodySm,
    color: colors.accent,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
  },
  historyMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingRight: spacing.sm,
  },
  historyText: {
    ...type.body,
    color: colors.text,
    flex: 1,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: radius.pill,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  emptyTitle: {
    ...type.heading,
    color: colors.text,
    marginBottom: 6,
    textAlign: 'center',
  },
  emptyBody: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  retryButton: {
    minHeight: 44,
    justifyContent: 'center',
    marginTop: spacing.lg,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  retryLabel: {
    ...type.button,
    color: colors.accentInk,
  },
  suggestWrap: {
    marginTop: spacing.xl,
    alignSelf: 'stretch',
    gap: spacing.sm,
  },
  suggestLabel: {
    ...type.label,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  suggestRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  suggestChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    maxWidth: '100%',
  },
  suggestText: {
    ...type.bodySm,
    color: colors.text,
  },
  resultsWrap: {
    flex: 1,
  },
  resultsScroll: {
    flex: 1,
  },
  resultsList: {
    paddingTop: spacing.sm,
    paddingBottom: layout.miniPlayer + spacing.xxl,
  },
  moreFooter: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    gap: 4,
  },
  moreFooterText: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  moreFooterAction: {
    ...type.label,
    color: colors.accent,
  },
});
