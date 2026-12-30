import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, useReducedMotion } from 'react-native-reanimated';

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
import { BackToTopButton, Chip, SearchField, useBackToTop } from '@/components/ui';
import { control, layout, motion, radius, spacing, type } from '@/constants/tokens';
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

export function SearchTab({ pushed = false }: { pushed?: boolean } = {}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);
  const [trendingTerms, setTrendingTerms] = useState<string[]>([]);
  const resultsRef = useRef<FlatList<Track>>(null);
  const backToTop = useBackToTop();
  const reduceMotion = useReducedMotion();
  const enter = reduceMotion ? undefined : FadeInDown.duration(motion.entrance);
  const enterStaggered = (index: number) =>
    reduceMotion ? undefined : FadeInDown.duration(motion.entrance).delay(index * motion.stagger);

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
      // Suggestions already occupy the results area; hide recent searches until
      // the suggestion list closes so two independent scroll views never stack.
      if (visibleSuggestions.length > 0) return null;
      if (search.history.length === 0) {
        return (
          <View style={styles.emptyState}>
            <View style={styles.emptyCard}>
              <EmptyBlock
                icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                title="Find your next song"
                body="Search artists, albums or tracks in any language — or paste a JioSaavn or YouTube link to play it."
              />
              {trendingTerms.length > 0 && (
                <View style={styles.suggestWrap}>
                  <Text style={styles.suggestLabel}>Trending now</Text>
                  <View style={styles.suggestRow}>
                    {trendingTerms.map((item) => (
                      <Chip
                        key={item}
                        label={item}
                        onPress={() => handleSearchPick(item)}
                      />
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
                  ? 'No connection right now. Your search text is kept — retry when you are back online.'
                  : `${search.error ?? 'Something went wrong.'} Your search text is kept.`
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
              title="No results found"
              body="Try another spelling, a recent search, or retry this search."
              actionLabel="Retry search"
              onAction={search.retry}
            />
            {suggestions.length > 0 && (
              <View style={styles.suggestWrap}>
                <Text style={styles.suggestLabel}>Try a recent search</Text>
                <View style={styles.suggestRow}>
                  {suggestions.map((item) => (
                    <Chip
                      key={item}
                      label={item}
                      onPress={() => handleSearchPick(item)}
                    />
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
          ref={resultsRef}
          data={search.tracks}
          onScroll={backToTop.onScroll}
          scrollEventThrottle={16}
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
          ListHeaderComponent={
            <View style={styles.resultsHeader}>
              <Text style={styles.resultsHeading}>Top results</Text>
              <Text style={styles.resultsCount}>
                {search.tracks.length}
                {search.hasMore ? '+' : ''} {search.tracks.length === 1 ? 'song' : 'songs'}
              </Text>
            </View>
          }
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
        <BackToTopButton
          visible={backToTop.visible}
          onPress={() => resultsRef.current?.scrollToOffset({ offset: 0, animated: true })}
          bottom={layout.miniPlayer + spacing.md}
        />
      </View>
    );
  };

  const visibleSuggestions = search.suggestions.slice(0, 5);
  // The source explainer is useful once, at the empty first-visit state. Once
  // there is history, a typed suggestion or results, it is just noise.
  const showSourceHint =
    search.status === 'idle' &&
    search.history.length === 0 &&
    visibleSuggestions.length === 0 &&
    !linkState;

  const handleBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/home');
  }, []);

  return (
    <>
      <TabScreen
        showMiniPlayer={!pushed}
        header={
          <Animated.View style={styles.headerBlock} entering={enter}>
            <View style={styles.titleRow}>
              <View style={styles.titleLead}>
                {pushed ? (
                  <PressableScale
                    onPress={handleBack}
                    style={styles.backButton}
                    accessibilityRole="button"
                    accessibilityLabel="Back">
                    <SymbolView
                      name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
                      size={20}
                      tintColor={tc.text}
                    />
                  </PressableScale>
                ) : null}
                <Text style={styles.title} accessibilityRole="header">
                  Search
                </Text>
              </View>
              <Text style={styles.titleCaption}>Songs, artists, albums</Text>
            </View>
            <SearchField
              value={search.query}
              onChangeText={(text) => {
                // Any edit invalidates the link result — it describes the
                // text that was submitted, not what's typed now.
                setLinkState(null);
                search.setQuery(text);
              }}
              placeholder="Search songs, albums, artists"
              accessibilityLabel="Search songs and albums"
              onSubmit={() => handleSubmit()}
              trailing={
                search.hasPending ? (
                  <PressableScale
                    onPress={() => handleSubmit()}
                    style={styles.searchGo}
                    accessibilityRole="button"
                    accessibilityLabel={`Search for ${search.query.trim()}`}>
                    <SymbolView
                      name={{ ios: 'arrow.right', android: 'arrow_forward', web: 'arrow_forward' }}
                      size={16}
                      tintColor={tc.onAccent}
                    />
                  </PressableScale>
                ) : undefined
              }
            />
            <View style={styles.sourceRow} accessibilityRole="group">
              {SOURCE_OPTIONS.map((option) => (
                <Chip
                  key={option.key}
                  label={option.label}
                  accessibilityLabel={`Search ${option.label}`}
                  accessibilityHint={option.hint}
                  selected={search.source === option.key}
                  onPress={() => search.setSource(option.key)}
                />
              ))}
            </View>
            {showSourceHint ? (
              <Text style={styles.sourceHint}>
                {SOURCE_OPTIONS.find((o) => o.key === search.source)?.hint}
              </Text>
            ) : null}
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
          {visibleSuggestions.length > 0 && search.status === 'idle' && (
            <ScrollView
              style={styles.suggestList}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              accessibilityLabel="Search suggestions">
              {visibleSuggestions.map((item, index) => (
                <Animated.View
                  key={item}
                  entering={enterStaggered(index)}>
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
  headerBlock: {
    gap: spacing.sm,
    width: '100%',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  titleLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minWidth: 0,
  },
  backButton: {
    width: control.md,
    height: control.md,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...type.screenTitle,
    color: c.text,
  },
  titleCaption: {
    ...type.bodySm,
    color: c.textSecondary,
    paddingBottom: spacing.xxs,
  },
  // The tappable search button — only rendered while the box holds text that
  // hasn't been searched yet, so it never shows up as a dead control.
  searchGo: {
    width: 36,
    height: 36,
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
    backgroundColor: c.surface1,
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
    ...type.bodyMedium,
    color: c.text,
  },
  linkBannerSubtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  sourceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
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
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.hairline,
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: control.touch,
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
  resultsWrap: {
    flex: 1,
  },
  resultsScroll: {
    flex: 1,
  },
  resultsHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  resultsHeading: {
    ...type.sectionTitle,
    color: c.text,
  },
  resultsCount: {
    ...type.metadata,
    color: c.textSecondary,
  },
  resultsList: {
    paddingTop: spacing.xs,
    paddingBottom: layout.miniPlayer + spacing.xxl,
  },
  moreFooter: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    gap: spacing.xs,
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
