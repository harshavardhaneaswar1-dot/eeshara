import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Keyboard, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Track } from '@/api/types';
import { getAllTrendingSongs } from '@/api/jiosaavn';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { HomeTab } from '@/components/home/home-tab';
import { SleepTimerSheet } from '@/components/home/sleep-timer-sheet';
import { SkeletonRows } from '@/components/home/skeleton-shelf';
import { LibraryTab } from '@/components/library/library-tab';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { TrackRow } from '@/components/track-row';
import { useToast } from '@/components/toast';
import { colors, fonts, motion, radius, spacing, type } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { useTrackSearch, type SearchSource } from '@/hooks/use-track-search';
import {
  languageLabel,
  loadPreferences,
  onLanguageChange,
  type Preferences,
} from '@/state/preferences';
import { useSavedPlaylists } from '@/state/playlists';
import { usePlayStats } from '@/state/play-stats';
import { usePlayerActions, usePlayerPrefs } from '@/state/player';
import { resetAppData } from '@/state/reset';
import { useArtworkReporter } from '@/utils/visible-artwork';

type TabKey = 'home' | 'search' | 'library';

/**
 * Home's ambient light, layered behind every zone: a violet wash that fades
 * into the flat background by mid-screen, plus a faint cyan glow behind the
 * greeting. Same recipe as the player's backdrop, dialed down.
 */
const AMBIENT_TOP: [string, string] = [colors.ambientVioletSoft, 'rgba(67, 56, 202, 0)'];
const AMBIENT_GLOW: [string, string] = [colors.accentFaint, 'rgba(51, 217, 232, 0)'];

type TabDef = {
  key: TabKey;
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
};

const TABS: TabDef[] = [
  { key: 'home', label: 'Home', icon: { ios: 'house.fill', android: 'home', web: 'home' } },
  { key: 'search', label: 'Search', icon: { ios: 'magnifyingglass', android: 'search', web: 'search' } },
  {
    key: 'library',
    label: 'Library',
    icon: { ios: 'music.note.list', android: 'library_music', web: 'library_music' },
  },
];

const SOURCE_OPTIONS: { key: SearchSource; label: string; hint: string }[] = [
  { key: 'combine', label: 'Combine', hint: 'Mixes JioSaavn + YouTube, alternating top hits' },
  { key: 'jiosaavn', label: 'JioSaavn', hint: 'High-quality audio, ranked by language' },
  { key: 'youtube', label: 'YouTube', hint: 'Largest catalog, ranked by views' },
];

/**
 * Greeting derived from a clock value rather than `Date.now()` read inline:
 * with `reactCompiler` on, an impure call during render can be frozen for the
 * screen's lifetime, leaving a greeting that never follows the hour. `now`
 * comes from `useNow`; it reads 0 until the first tick lands.
 */
function timeGreeting(now: number): string {
  const hour = new Date(now).getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function HomeScreen() {
  const [tab, setTab] = useState<TabKey>('home');
  const [searchFocused, setSearchFocused] = useState(false);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [timerVisible, setTimerVisible] = useState(false);
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);
  const [trendingTerms, setTrendingTerms] = useState<string[]>([]);

  // Trending chips for the empty search state — module-cached, so this costs
  // nothing when HomeTab already warmed the feed.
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
  const search = useTrackSearch();
  // Sleep state plus the playback callbacks — Home never renders progress, so
  // it stays off the once-per-second transport slice.
  const player = usePlayerActions();
  const { sleepUntil, sleepEndOfTrack } = usePlayerPrefs();
  const toast = useToast();
  // Stable identities so TrackRow's memo survives — an inline arrow here would
  // rebuild every visible row on each parent render.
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
  const { clearStats } = usePlayStats();
  const { playlists } = useSavedPlaylists();
  const searchArt = useArtworkReporter<Track>((item) => item.artwork);
  const sleepActive = sleepUntil !== null || sleepEndOfTrack;
  const now = useNow(15_000, sleepActive);
  // Separate minute-resolution clock for the greeting — cheap, and it keeps
  // render pure (see timeGreeting).
  const clock = useNow(60_000);
  const sleepMinutes =
    sleepUntil !== null && now > 0 ? Math.ceil(Math.max(sleepUntil - now, 0) / 60000) : null;

  // Tab switches swap the whole content zone; a quick opacity dip around the
  // swap reads as a crossfade instead of a hard cut. Skipped for reduce-motion
  // and on first mount (no swap happened yet).
  const reduceMotion = useReducedMotion();
  const zoneBFade = useSharedValue(1);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (reduceMotion) return;
    zoneBFade.value = withSequence(
      withTiming(0, { duration: motion.micro }),
      withTiming(1, { duration: motion.move }),
    );
  }, [reduceMotion, tab, zoneBFade]);
  const zoneBStyle = useAnimatedStyle(() => ({ opacity: zoneBFade.value }));

  const refreshPrefs = useCallback(() => {
    let cancelled = false;
    loadPreferences().then((value) => {
      if (!cancelled) setPrefs(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Settings is a *pushed* screen, so Home stays mounted behind it — a
  // load-once effect would keep the old language/name after an edit, leaving
  // the greeting, Artists shelf and Trending shelf on the previous language.
  // Reload when Home regains focus, and also on the language signal, which
  // Settings fires the instant a language card is tapped (before Save).
  useFocusEffect(refreshPrefs);
  useEffect(() => onLanguageChange(refreshPrefs), [refreshPrefs]);

  const handleSearchBack = () => {
    Keyboard.dismiss();
    setSearchFocused(false);
    search.setQuery('');
    setTab('home');
  };

  const handleSearchClear = () => {
    search.setQuery('');
  };

  // Picking a saved entry or a suggestion chip is the explicit act that runs
  // the search — it fills the box and submits it in one tap.
  const handleSearchPick = (term: string) => {
    search.submit(term);
  };

  const handleResetApp = () => {
    Alert.alert(
      'Reset app?',
      'This erases your name, language, search history, play history and favorites. You will go through setup again.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            resetAppData().then(() => {
              search.clearHistory();
              player.clearHistory();
              clearStats();
              router.replace('/');
            });
          },
        },
      ],
    );
  };

  const renderZoneA = () => {
    if (tab === 'search') {
      return (
        <Animated.View style={styles.searchBlock} entering={FadeInDown.duration(motion.entrance)}>
          <View style={[styles.searchField, searchFocused && styles.searchFieldFocused]}>
            <PressableScale
              onPress={handleSearchBack}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close search">
              <SymbolView
                name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
                size={18}
                tintColor={colors.textSecondary}
              />
            </PressableScale>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={16}
              tintColor={colors.textSecondary}
            />
            <TextInput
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
                onPress={handleSearchClear}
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
      );
    }

    if (tab === 'library') {
      return (
        <View style={styles.zoneARow}>
          <Text style={styles.zoneTitle}>Your Library</Text>
          <Text style={styles.libraryCount}>
            {playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'}
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.zoneARow}>
        <View style={styles.greetingWrap}>
          <Text style={styles.greeting}>
            {timeGreeting(clock)}
            {prefs?.name ? `, ${prefs.name}` : ''}
          </Text>
          <Text style={styles.tagline}>
            {prefs ? `${languageLabel(prefs.language)} · ` : ''}Your songs. Your vibe.
          </Text>
        </View>
        <View style={styles.headerActions}>
          <PressableScale
            onPress={() => router.push('/charts')}
            hitSlop={10}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Open top charts">
            <SymbolView
              name={{ ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' }}
              size={20}
              tintColor={colors.textSecondary}
            />
          </PressableScale>
          <PressableScale
            onPress={() => setTimerVisible(true)}
            hitSlop={10}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel={
              sleepActive
                ? sleepEndOfTrack
                  ? 'Sleep timer active, stops at end of track'
                  : sleepMinutes !== null
                    ? `Sleep timer active, ${sleepMinutes} minutes left`
                    : 'Sleep timer active'
                : 'Set sleep timer'
            }>
            <SymbolView
              name={{ ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' }}
              size={20}
              tintColor={sleepActive ? colors.accent : colors.textSecondary}
            />
          </PressableScale>
          <PressableScale
            onPress={() => router.push('/settings')}
            hitSlop={10}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Open settings">
            <SymbolView
              name={{ ios: 'gearshape.fill', android: 'settings', web: 'settings' }}
              size={20}
              tintColor={colors.textSecondary}
            />
          </PressableScale>
        </View>
      </View>
    );
  };

  const renderSearchResults = () => {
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
                      hitSlop={10}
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
            renderItem={({ item }) => (
              // No `entering` on virtualized rows (see search results note).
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
            // invisible. The rows just appear; the panel entrance still plays.
            <TrackRow
              track={item}
              onPress={() => {
                search.recordQuery();
                // Started on its own, so the player builds the reference list
                // behind it instead of queuing every other search hit.
                player.playTrack(item, { seedYouTube: true });
              }}
              onPlayNext={handlePlayNext}
              onAddToQueue={handleAddToQueue}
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
        />
      </View>
    );
  };

  const renderZoneB = () => {
    if (tab === 'search') {
      const visibleSuggestions = search.suggestions.slice(0, 5);
      return (
        <View style={styles.searchBody}>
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
                    hitSlop={10}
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
          {renderSearchResults()}
        </View>
      );
    }

    if (tab === 'library') {
      return <LibraryTab onReset={handleResetApp} />;
    }

    return (
      <HomeTab language={prefs?.language ?? 'en'} />
    );
  };

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <StatusBar style="light" />
        <LinearGradient
          pointerEvents="none"
          colors={AMBIENT_TOP}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.ambientTop}
        />
        <LinearGradient
          pointerEvents="none"
          colors={AMBIENT_GLOW}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.ambientGlow}
        />
        <View style={[styles.zoneA, tab === 'search' && styles.zoneASearch]}>{renderZoneA()}</View>
        <Animated.View style={[styles.zoneB, zoneBStyle]}>{renderZoneB()}</Animated.View>
        <View style={styles.zoneCDock}>
          <NowPlayingBubble />
          <View style={styles.zoneC}>
            {TABS.map((item) => {
              const isActive = tab === item.key;
              const tint = isActive ? colors.accent : colors.textSecondary;
              return (
                <PressableScale
                  key={item.key}
                  onPress={() => setTab(item.key)}
                  hitSlop={10}
                  style={[styles.tabItem, isActive && styles.tabItemActive]}
                  accessibilityRole="tab"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: isActive }}>
                  <SymbolView name={item.icon} size={20} tintColor={tint} />
                  <Text style={[styles.tabLabel, { color: tint }]}>{item.label}</Text>
                </PressableScale>
              );
            })}
          </View>
        </View>
        <SleepTimerSheet visible={timerVisible} onClose={() => setTimerVisible(false)} />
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
  ambientTop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 420,
  },
  ambientGlow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 220,
  },
  zoneA: {
    minHeight: 76,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  zoneASearch: {
    paddingVertical: 6,
  },
  zoneB: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    overflow: 'hidden',
  },
  zoneCDock: {
    paddingBottom: spacing.xs,
  },
  zoneC: {
    height: 64,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
    backgroundColor: colors.glassStrong,
  },
  zoneARow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  greetingWrap: {
    flex: 1,
    minWidth: 0,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  headerButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  libraryCount: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  zoneTitle: {
    ...type.display,
    color: colors.text,
  },
  greeting: {
    ...type.displayLg,
    color: colors.text,
  },
  tagline: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: 2,
  },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 44,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  searchFieldFocused: {
    borderColor: colors.accent,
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
  searchBlock: {
    gap: spacing.sm,
    width: '100%',
  },
  sourceRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  sourcePill: {
    paddingHorizontal: 14,
    height: 28,
    borderRadius: 14,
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
    opacity: 0.8,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    // 16 also keeps iOS from zooming the field on focus.
    fontSize: 16,
    fontFamily: fonts.body,
    padding: 0,
  },
  sectionHeading: {
    ...type.display,
    color: colors.text,
    marginBottom: spacing.md,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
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
  },
  emptyBody: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  resultsScroll: {
    flex: 1,
  },
  resultsWrap: {
    flex: 1,
    gap: spacing.xs,
  },
  resultsList: {
    paddingVertical: spacing.sm,
  },
  historyWrap: {
    flex: 1,
    paddingTop: spacing.xs,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  clearLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accent,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.sm,
  },
  historyMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
    minWidth: 0,
    paddingVertical: 2,
    borderRadius: radius.xs,
  },
  historyText: {
    flex: 1,
    ...type.body,
    color: colors.text,
  },
  suggestWrap: {
    marginTop: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  suggestLabel: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  suggestRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
    maxWidth: 320,
  },
  suggestChip: {
    paddingHorizontal: 14,
    height: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairline,
    maxWidth: 140,
  },
  suggestText: {
    ...type.bodySm,
    color: colors.text,
  },
  searchBody: {
    flex: 1,
  },
  // Suggestions are a vertical list — capped to 5 rows (~180px) so results
  // never get pushed off screen; overflow scrolls inside this block.
  suggestList: {
    maxHeight: 180,
    paddingVertical: spacing.xs,
  },
  suggestItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.sm,
  },
  suggestItemText: {
    flex: 1,
    ...type.body,
    color: colors.text,
  },
  retryButton: {
    marginTop: spacing.lg,
    height: 44,
    paddingHorizontal: 28,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryLabel: {
    ...type.body,
    fontFamily: fonts.bodyBold,
    color: colors.accentInk,
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
    paddingHorizontal: spacing.md,
    minWidth: 64,
    borderRadius: radius.md,
  },
  tabItemActive: {
    backgroundColor: colors.accentSoft,
  },
  tabLabel: {
    ...type.label,
  },
});
