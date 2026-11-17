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
  type TextInputInstance,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { getAllTrendingSongs } from '@/api/jiosaavn';
import { isMusicLinkQuery, resolveMusicLink } from '@/api/music-link';
import type { Track } from '@/api/types';
import { EmptyBlock } from '@/components/home/empty-block';
import { SkeletonRows } from '@/components/home/skeleton-shelf';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { TrackRow } from '@/components/track-row';
import { useToast } from '@/components/toast';
import { control, fonts, layout, motion, radius, spacing, type } from '@/constants/tokens';
import { useTrackSearch, type SearchSource } from '@/hooks/use-track-search';
import { usePlayerActions } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { useArtworkReporter } from '@/utils/visible-artwork';

const SOURCE_OPTIONS: { key: SearchSource; label: string; hint: string }[] = [
  { key: 'combine', label: 'Combine', hint: 'Mixes JioSaavn + YouTube, alternating top hits' },
  { key: 'jiosaavn', label: 'JioSaavn', hint: 'High-quality audio, ranked by language' },
  { key: 'youtube', label: 'YouTube', hint: 'Largest catalog, ranked by views' },
];

type LinkState =
  | { kind: 'busy' }
  | { kind: 'playing'; title: string; subtitle: string }
  | { kind: 'error'; message: string }
  | null;

/**
 * The search APIs surface raw fetch failures, so both platforms' wording —
 * "Network request failed" on native, "Failed to fetch" on web — plus the
 * usual socket codes mean the request never reached the server. A timeout is
 * deliberately excluded: the server may simply be slow, so that stays a
 * generic search failure rather than a false offline claim.
 */
function isOfflineError(message: string | null): boolean {
  if (!message) return false;
  return /network request failed|failed to fetch|load failed|network ?error|no internet|internet connection|offline|econn\w*|enotfound|eai_again|net::err_/i.test(
    message,
  );
}

export function SearchTab() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [searchFocused, setSearchFocused] = useState(false);
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);
  const [trendingTerms, setTrendingTerms] = useState<string[]>([]);
  const inputRef = useRef<TextInputInstance>(null);
  const focusedOnce = useRef(false);

  const search = useTrackSearch();
  const player = usePlayerActions();
  const toast = useToast();
  const searchArt = useArtworkReporter<Track>((item) => item.artwork);

  // A pasted link resolves outside the search pipeline — this tracks its
  // progress so the screen shows what happened instead of junk results.
  const [linkState, setLinkState] = useState<LinkState>(null);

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

  // Pasting a JioSaavn or YouTube link into the box and pressing search plays
  // it directly — the song-title search APIs would return nothing useful for a
  // URL. Everything else searches as usual.
  const handleSubmit = useCallback(
    async (value?: string) => {
      const text = (value ?? search.query).trim();
      if (!isMusicLinkQuery(text)) {
        setLinkState(null);
        search.submit(value);
        return;
      }
      Keyboard.dismiss();
      setLinkState({ kind: 'busy' });
      try {
        const resolved = await resolveMusicLink(text);
        if (resolved.kind === 'track') {
          const { track } = resolved;
          // Same queue behavior as tapping a result: the song brings its own
          // YouTube suggestions so the queue never dead-ends after one track.
          player.playTrack(track, { forceYouTubeRelated: true });
          toast(`Playing “${track.title}”`);
          setLinkState({ kind: 'playing', title: track.title, subtitle: track.artist });
        } else {
          const { playlist } = resolved;
          if (playlist.tracks.length === 0) {
            throw new Error('That playlist has no playable songs.');
          }
          player.playFromList(playlist.tracks, 0);
          toast(`Playing “${playlist.title}”`);
          const songs = playlist.tracks.length;
          setLinkState({
            kind: 'playing',
            title: playlist.title,
            subtitle: `${songs} ${songs === 1 ? 'song' : 'songs'} playing`,
          });
        }
        // Clear the box so the screen settles into idle — no junk search runs.
        search.setQuery('');
      } catch (error) {
        setLinkState({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Could not open that link.',
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the live query; `search` is rebuilt every render
    [search.query, search.submit, search.setQuery, player, toast],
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
            <View style={styles.emptyCard}>
              <EmptyBlock
                icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                title="Find your next song"
                body="Search for artists, albums, or tracks in any language."
              />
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
                    tintColor={tc.textSecondary}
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
                    tintColor={tc.textSecondary}
                  />
                </PressableScale>
              </View>
            )}
          />
        </View>
      );
    }

    if (search.status === 'error') {
      const offline = isOfflineError(search.error);
      return (
        <View style={styles.emptyState} accessibilityLiveRegion="polite">
          <View style={styles.emptyCard}>
            <EmptyBlock
              tone={offline ? 'neutral' : 'danger'}
              icon={
                offline
                  ? {
                      ios: 'wifi.exclamationmark',
                      android: 'signal_wifi_statusbar_connected_no_internet_4',
                      web: 'cloud_off',
                    }
                  : { ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }
              }
              title={offline ? "You're offline" : 'Search failed'}
              body={
                offline
                  ? 'Check your connection and try again.'
                  : (search.error ?? 'Something went wrong.')
              }
              actionLabel="Retry search"
              onAction={search.retry}
            />
          </View>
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
          <View style={styles.emptyCard}>
            <EmptyBlock
              icon={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              title={`No results for “${search.query.trim()}”`}
              body="Try another spelling or search a different source."
            />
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
                // Started on its own, so the queue behind it comes from the
                // song's YouTube suggestions — not from the other search hits.
                player.playTrack(item, { forceYouTubeRelated: true });
              }}
              onPlayNext={handlePlayNext}
              onAddToQueue={handleAddToQueue}
              onAddToPlaylist={setPickerTrack}
            />
          )}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.resultsScroll}
          removeClippedSubviews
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
                <ActivityIndicator size="small" color={tc.accent} />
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
            ) : undefined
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
                tintColor={tc.textSecondary}
              />
              <TextInput
                ref={inputRef}
                style={styles.searchInput}
                value={search.query}
                onChangeText={(text) => {
                  // Any edit invalidates the link result — it describes the
                  // text that was submitted, not what's typed now.
                  setLinkState(null);
                  search.setQuery(text);
                }}
                placeholder="Search songs, albums..."
                placeholderTextColor={tc.textSecondary}
                accessibilityLabel="Search songs and albums"
                returnKeyType="search"
                onSubmitEditing={() => handleSubmit()}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
              />
              {search.hasPending && (
                <PressableScale
                  onPress={() => handleSubmit()}
                  hitSlop={10}
                  style={styles.searchGo}
                  accessibilityRole="button"
                  accessibilityLabel={`Search for ${search.query.trim()}`}>
                  <SymbolView
                    name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                    size={15}
                    tintColor={tc.accentInk}
                  />
                </PressableScale>
              )}
              {search.query.length > 0 && (
                <PressableScale
                  onPress={() => {
                    setLinkState(null);
                    search.setQuery('');
                  }}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search text">
                  <SymbolView
                    name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                    size={18}
                    tintColor={tc.textSecondary}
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
          {linkState && (
            <View
              style={[styles.linkBanner, linkState.kind === 'error' && styles.linkBannerError]}
              accessibilityLiveRegion="polite">
              {linkState.kind === 'busy' ? (
                <ActivityIndicator size="small" color={tc.accent} />
              ) : (
                <SymbolView
                  name={
                    linkState.kind === 'error'
                      ? { ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }
                      : { ios: 'play.circle.fill', android: 'play_circle', web: 'play_circle' }
                  }
                  size={20}
                  tintColor={linkState.kind === 'error' ? tc.danger : tc.accent}
                />
              )}
              <View style={styles.linkBannerText}>
                <Text numberOfLines={1} style={styles.linkBannerTitle}>
                  {linkState.kind === 'busy'
                    ? 'Opening link…'
                    : linkState.kind === 'error'
                      ? "Couldn't open that link"
                      : `Playing “${linkState.title}”`}
                </Text>
                {linkState.kind !== 'busy' && (
                  <Text numberOfLines={1} style={styles.linkBannerSubtitle}>
                    {linkState.kind === 'error' ? linkState.message : linkState.subtitle}
                  </Text>
                )}
              </View>
            </View>
          )}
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
                      tintColor={tc.textSecondary}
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

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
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
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  searchFieldFocused: {
    borderColor: c.accent,
  },
  searchInput: {
    flex: 1,
    color: c.text,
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
    backgroundColor: c.accent,
  },
  linkBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    marginBottom: spacing.md,
  },
  linkBannerError: {
    borderColor: c.danger,
  },
  linkBannerText: {
    flex: 1,
    gap: 2,
  },
  linkBannerTitle: {
    color: c.text,
    fontSize: 14,
    fontFamily: fonts.body,
  },
  linkBannerSubtitle: {
    color: c.textSecondary,
    fontSize: 12,
    fontFamily: fonts.body,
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
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  sourcePillActive: {
    backgroundColor: c.accentSoft,
    borderColor: c.accent,
  },
  sourcePillLabel: {
    color: c.textSecondary,
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
  },
  sourcePillLabelActive: {
    color: c.accent,
  },
  sourceHint: {
    ...type.bodySm,
    color: c.textSecondary,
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
    color: c.text,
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
    color: c.text,
  },
  clearLabel: {
    ...type.bodySm,
    color: c.accent,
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
    color: c.text,
    flex: 1,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
  },
  emptyCard: {
    width: '100%',
    maxWidth: 420,
  },
  suggestWrap: {
    marginTop: spacing.xl,
    alignSelf: 'stretch',
    gap: spacing.sm,
  },
  suggestLabel: {
    ...type.label,
    color: c.textSecondary,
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
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    maxWidth: '100%',
  },
  suggestText: {
    ...type.bodySm,
    color: c.text,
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
    color: c.textSecondary,
    textAlign: 'center',
  },
  moreFooterAction: {
    ...type.label,
    color: c.accent,
  },
});
