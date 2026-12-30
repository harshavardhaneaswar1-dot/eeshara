import { RouteErrorFallback } from '@/components/route-error-fallback';
import Constants from 'expo-constants';
import { router, useIsFocused, useNavigation } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyBlock } from '@/components/home/empty-block';
import { SleepTimerSheet } from '@/components/home/sleep-timer-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { StorageSettingsRow } from '@/components/storage/storage-settings-row';
import { AutoThemeCard, ThemePreviewCard } from '@/components/theme-preview';
import { useToast } from '@/components/toast';
import { Chip, SettingsGroup, SettingsRow } from '@/components/ui';
import {
  control,
  opacity,
  radius,
  spacing,
  type,
} from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { useNow } from '@/hooks/use-now';
import { useDownloads } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import { loadMemory } from '@/state/memory';
import { usePlayStats } from '@/state/play-stats';
import { usePlayerActions, usePlayerPrefs, usePlayerQueue } from '@/state/player';
import { useSavedPlaylists } from '@/state/playlists';
import {
    applyLanguage,
    COUNTRIES,
    getAudioQuality,
    getAutoplay,
    isPreferencesLoadFailed,
    LANGUAGES,
    loadPreferences,
    savePreferences,
    setAudioQuality,
    setAutoplay,
    type AudioQuality,
    type CountryCode,
    type LanguageCode,
} from '@/state/preferences';
import { resetAppData } from '@/state/reset';
import { clearSearchHistory } from '@/state/search-history';
import { setTheme, setThemeMode } from '@/state/theme';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';
import {
    type ThemeColors,
    usePalette,
    useThemeMode,
    useThemedColors,
    useThemedStyles,
} from '@/theme';
import { FEATURED_THEME_IDS, THEMES, THEME_LIST, type Palette } from '@/theme/palettes';

/** Static index for the local-only settings filter — nothing here is persisted. */
const SETTINGS_SECTIONS = [
  { title: 'Profile', keywords: 'name language region save' },
  { title: 'Appearance', keywords: 'accent colour color theme palette' },
  { title: 'Playback', keywords: 'sleep timer stats autoplay audio quality data saver' },
  { title: 'Assistant', keywords: 'ai providers keys persona documents upload embeddings knowledge base' },
  { title: 'Data', keywords: 'history recent memory share storage cache reset diagnostics errors crash logs' },
  { title: 'About', keywords: 'version updates terms jiosaavn youtube' },
] as const;

type SettingsSectionTitle = (typeof SETTINGS_SECTIONS)[number]['title'];

export default function SettingsScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const player = usePlayerActions();
  const playerQueue = usePlayerQueue();
  const favorites = useFavorites();
  const playlists = useSavedPlaylists();
  const downloads = useDownloads();
  const playStats = usePlayStats();
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const isFocused = useIsFocused();
  // Provider subscription — the screen re-renders in place on every change so
  // the picker's checkmark (and, after style conversion, the page itself)
  // follows the new palette instantly.
  const { id: themeId } = usePalette();
  const autoTheme = useThemeMode();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<LanguageCode | null>(null);
  const [country, setCountry] = useState<CountryCode | null>(null);
  const [quality, setQuality] = useState<AudioQuality>('320');
  const [autoplay, setAutoplayState] = useState(getAutoplay());
  const [timerVisible, setTimerVisible] = useState(false);
  const [baseline, setBaseline] = useState<{ name: string; country: CountryCode } | null>(null);
  const [filter, setFilter] = useState('');
  const [section, setSection] = useState<'All' | SettingsSectionTitle>('All');

  useEffect(() => {
    let cancelled = false;
    loadPreferences().then((prefs) => {
      if (cancelled) return;
      setQuality(getAudioQuality());
      setAutoplayState(getAutoplay());
      if (!prefs) {
        // `null` means either "no profile yet" or a failed read. Only the
        // latter is worth announcing — otherwise the blank fields look lost.
        if (isPreferencesLoadFailed()) toast('Could not load your settings', 'warning');
        return;
      }
      setName(prefs.name);
      setLanguage(prefs.language);
      setCountry(prefs.country);
      setBaseline({ name: prefs.name.trim(), country: prefs.country });
    });
    return () => {
      cancelled = true;
    };
  }, [toast]);

  // Language applies instantly, so only the name and region are pending edits.
  // With no saved profile (baseline null) the filled form itself counts as a
  // pending edit — otherwise a wiped profile could never be saved from here.
  const dirty =
    baseline === null
      ? name.trim().length > 0 && country !== null
      : name.trim() !== baseline.name || country !== baseline.country;
  const canSave = Boolean(language && country && name.trim().length > 0 && dirty);

  const confirmDiscard = useCallback(
    () =>
      confirm({
        title: 'Discard changes?',
        message: "Your profile edits haven't been saved.",
        confirmLabel: 'Discard',
        cancelLabel: 'Keep editing',
        destructive: true,
      }),
    [],
  );

  const navigation = useNavigation();
  const allowLeaveRef = useRef(false);

  const leave = useCallback(() => {
    allowLeaveRef.current = true;
    if (router.canGoBack()) router.back();
    else router.replace('/home');
  }, []);

  const close = useCallback(async () => {
    if (dirty) {
      const discard = await confirmDiscard();
      if (!discard) return;
    }
    leave();
  }, [confirmDiscard, dirty, leave]);

  // Android hardware back gets the same guard as the header button. Returning
  // `true` keeps the navigator from popping while the dialog is deciding.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!dirty || !isFocused) return false;
      void confirmDiscard().then((discard) => {
        if (discard) leave();
      });
      return true;
    });
    return () => subscription.remove();
  }, [confirmDiscard, dirty, isFocused, leave]);

  // iOS edge-swipe / any other removal goes through `beforeRemove`, so the
  // unsaved-changes prompt is not bypassed outside Android.
  useEffect(() => {
    type NavAction = Parameters<typeof navigation.dispatch>[0];
    type BeforeRemoveEvent = {
      preventDefault?: () => void;
      data?: { action?: NavAction };
    };
    const nav = navigation as unknown as {
      addListener: (
        name: 'beforeRemove',
        callback: (event: BeforeRemoveEvent) => void,
      ) => () => void;
      dispatch: (action: NavAction) => void;
    };
    if (typeof nav.addListener !== 'function') return;
    const unsubscribe = nav.addListener('beforeRemove', (event) => {
      if (!dirty || !isFocused || allowLeaveRef.current) return;
      event.preventDefault?.();
      const action = event.data?.action;
      void confirmDiscard().then((discard) => {
        if (!discard || !action) return;
        allowLeaveRef.current = true;
        nav.dispatch(action);
      });
    });
    return unsubscribe;
  }, [navigation, dirty, isFocused, confirmDiscard]);

  const save = async () => {
    if (!language || !country || name.trim().length === 0) return;
    const trimmedName = name.trim();
    try {
      await savePreferences(trimmedName, language, country);
      setBaseline({ name: trimmedName, country });
      haptics.success();
      toast('Saved');
    } catch {
      haptics.light();
      toast('Could not save');
    }
  };

  const changeQuality = (value: AudioQuality) => {
    setQuality(value);
    setAudioQuality(value).then(() => {
      toast(value === '96' ? 'Data saver on (96 kbps)' : 'High quality (320 kbps)');
    });
  };

  const changeTheme = (item: Palette) => {
    if (themeId === item.id) return;
    const previous = themeId;
    // Auto stays on: choosing a colour while it runs just changes the fallback
    // used for covers that cannot supply a readable tone.
    const fallbackOnly = autoTheme === 'auto';
    void setTheme(item.id).then(() =>
      toast({
        message: fallbackOnly
          ? `${item.label} saved as auto fallback`
          : `${item.label} theme on`,
        actionLabel: 'Undo',
        onAction: () => {
          void setTheme(previous).then(() =>
            toast(
              fallbackOnly
                ? `${THEMES[previous].label} fallback restored`
                : `${THEMES[previous].label} theme restored`,
            ),
          );
        },
      }),
    );
  };

  const toggleAutoTheme = () => {
    const next = autoTheme === 'auto' ? 'manual' : 'auto';
    haptics.light();
    void setThemeMode(next).then(() =>
      toast(
        next === 'auto'
          ? 'Auto theme on - follows each song'
          : 'Auto theme off - selected colour restored',
      ),
    );
  };

  const toggleAutoplay = () => {
    const next = !autoplay;
    setAutoplayState(next);
    void setAutoplay(next);
    haptics.light();
    toast(next ? 'Related songs autoplay on' : 'Related songs autoplay off');
  };

  const clearHistory = async () => {
    const ok = await confirm({
      title: 'Clear search history?',
      message: 'Your recent searches will be removed.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;
    clearSearchHistory()
      .then(() => toast('Search history cleared'))
      .catch(() => {
        // history clear is best-effort
      });
  };

  const clearRecentlyPlayed = async () => {
    const ok = await confirm({
      title: 'Clear recently played?',
      message: 'Your play history will be removed.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;
    player.clearHistory();
    toast('Recently played cleared');
  };

  const exportLibrary = async () => {
    const memory = await loadMemory();
    const payload = {
      app: 'Eeshara',
      format: 'eeshara-library-v1',
      exportedAt: new Date().toISOString(),
      profile: {
        name: name || null,
        language,
        country,
        audioQuality: quality,
      },
      favorites: favorites.favorites,
      playlists: playlists.playlists,
      downloads: downloads.downloadedTracks,
      stats: {
        totalPlays: playStats.totalPlays,
        distinctTracks: playStats.distinctTracks,
        topTracks: playStats.topTracks,
      },
      recentlyPlayed: playerQueue.history.slice(0, 500),
      memory,
    };
    const message = JSON.stringify(payload, null, 2);
    Share.share({
      title: 'Eeshara library',
      message,
    })
      .then(() => {
        haptics.success();
        toast('Library ready to share');
      })
      .catch(() => {
        toast('Could not open the share sheet');
      });
  };

  const checkForUpdates = async () => {
    router.push('/updates');
  };

  const resetApp = async () => {
    const ok = await confirm({
      title: 'Reset app?',
      message:
        'This erases everything stored on this device: your name, language, region, saved playlists, favorites, search and play history, listening stats, downloaded music files, torrent records, chat history, memory notes, AI document index, saved API keys, cached embeddings and preferences. This cannot be undone, and you will go through setup again.',
      confirmLabel: 'Reset',
      destructive: true,
    });
    if (!ok) return;
    await resetAppData();
    player.clearHistory();
    router.replace('/');
  };

  const { sleepUntil, sleepEndOfTrack } = usePlayerPrefs();
  const now = useNow(15_000, sleepUntil !== null);
  const remainingMin =
    sleepUntil !== null && now > 0 ? Math.ceil(Math.max(sleepUntil - now, 0) / 60000) : null;
  const sleepLabel = sleepEndOfTrack
    ? 'Sleep timer — ends at track end'
    : remainingMin !== null
      ? `Sleep timer — ${remainingMin} min left`
      : 'Sleep timer';

  const query = filter.trim().toLowerCase();
  const visibleSections = SETTINGS_SECTIONS.filter(
    (item) =>
      (section === 'All' || section === item.title) &&
      (query === '' || `${item.title} ${item.keywords}`.toLowerCase().includes(query)),
  );
  const shows = (title: SettingsSectionTitle) =>
    visibleSections.some((item) => item.title === title);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title="Settings"
        subtitle="Your library, your device"
        backLabel="Back to home"
        onBack={close}
      />

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag">
        <View style={styles.hero}>
          <View style={styles.avatar}>
            <Text style={styles.avatarLabel}>{(name.trim()[0] ?? 'E').toUpperCase()}</Text>
          </View>
          <View style={styles.heroText}>
            <Text numberOfLines={1} style={styles.heroName}>
              {name.trim() || 'Your profile'}
            </Text>
            <Text style={styles.heroMeta}>No account · nothing leaves this phone</Text>
          </View>
        </View>

        <View style={styles.filterBlock}>
          <View style={styles.filterField}>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={16}
              tintColor={tc.textSecondary}
            />
            <TextInput
              value={filter}
              onChangeText={setFilter}
              placeholder="Find a setting"
              placeholderTextColor={tc.textSecondary}
              autoCorrect={false}
              autoCapitalize="none"
              style={styles.filterInput}
              accessibilityLabel="Find a setting"
            />
            {filter ? (
              <PressableScale
                onPress={() => setFilter('')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear setting search">
                <SymbolView
                  name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                  size={16}
                  tintColor={tc.textSecondary}
                />
              </PressableScale>
            ) : null}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterChips}>
            {(['All', ...SETTINGS_SECTIONS.map((item) => item.title)] as const).map((item) => (
              <Chip
                key={item}
                label={item}
                selected={section === item}
                onPress={() => setSection(item)}
              />
            ))}
          </ScrollView>
          {visibleSections.length === 0 ? (
            <EmptyBlock
              icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              title="No matching settings"
              body="Try another word, or clear the filter to see everything."
              actionLabel="Show all"
              onAction={() => {
                setFilter('');
                setSection('All');
              }}
            />
          ) : null}
        </View>

        {dirty && !shows('Profile') ? (
          <PressableScale
            onPress={save}
            haptic={false}
            style={[styles.save, !canSave && styles.saveDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Save profile">
            <Text style={styles.saveLabel}>Save profile changes</Text>
          </PressableScale>
        ) : null}

        {shows('Profile') ? (
        <SettingsGroup title="Profile">
          <Text style={styles.label}>Your name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Your name"
            placeholderTextColor={tc.textSecondary}
            maxLength={20}
            autoCapitalize="words"
            autoCorrect={false}
            style={styles.input}
            accessibilityLabel="Your name"
          />

          <Text style={[styles.label, styles.labelSpaced]}>Your language — applies instantly</Text>
          <View
            style={styles.languageGrid}
            accessibilityRole="radiogroup"
            accessibilityLabel="Your language">
            {LANGUAGES.map((item) => (
              <PressableScale
                key={item.code}
                onPress={() => {
                  setLanguage(item.code);
                  // Applies to search ranking immediately — Save only persists
                  // the rest of the profile.
                  applyLanguage(item.code);
                }}
                style={[
                  styles.languageCard,
                  language === item.code && styles.languageCardActive,
                ]}
                accessibilityRole="radio"
                accessibilityState={{ checked: language === item.code }}>
                <Text style={styles.languageLabel}>{item.label}</Text>
                <Text style={styles.languageNative}>{item.native}</Text>
              </PressableScale>
            ))}
          </View>

          <Text style={[styles.label, styles.labelSpaced]}>Your region</Text>
          <View
            style={styles.languageGrid}
            accessibilityRole="radiogroup"
            accessibilityLabel="Your region">
            {COUNTRIES.map((item) => (
              <PressableScale
                key={item.code}
                onPress={() => setCountry(item.code)}
                style={[
                  styles.languageCard,
                  country === item.code && styles.languageCardActive,
                ]}
                accessibilityRole="radio"
                accessibilityState={{ checked: country === item.code }}>
                <Text style={styles.languageLabel}>{item.label}</Text>
                <Text style={styles.languageNative}>{item.native}</Text>
              </PressableScale>
            ))}
          </View>

          <PressableScale
            onPress={save}
            disabled={!canSave}
            haptic={false}
            style={[styles.save, !canSave && styles.saveDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Save profile">
            <Text style={styles.saveLabel}>Save changes</Text>
          </PressableScale>
          {dirty ? (
            <Text style={[styles.hint, styles.hintWarning]} accessibilityLiveRegion="polite">
              Unsaved changes
            </Text>
          ) : null}
          <Text style={styles.hint}>
            Your language decides which playlists the home page builds. Your region tunes which
            songs are available.
          </Text>
        </SettingsGroup>
        ) : null}

        {shows('Appearance') ? (
        <SettingsGroup title="Appearance">
          <Text style={[styles.label, styles.labelSpaced]}>Theme - applies instantly</Text>
          <View style={styles.autoThemeWrap}>
            <AutoThemeCard
              active={autoTheme === 'auto'}
              fallback={THEMES[themeId]}
              onPress={toggleAutoTheme}
            />
          </View>
          <View
            style={styles.languageGrid}
            accessibilityRole="radiogroup"
            accessibilityLabel="Accent colour">
            {FEATURED_THEME_IDS.map((id) => {
              const item = THEMES[id];
              return (
                <ThemePreviewCard
                  key={item.id}
                  palette={item}
                  active={themeId === item.id}
                  note={autoTheme === 'auto' && themeId === item.id ? 'Fallback' : undefined}
                  onPress={() => changeTheme(item)}
                />
              );
            })}
            <PressableScale
              onPress={() => router.push('/appearance')}
              style={[
                styles.languageCard,
                !FEATURED_THEME_IDS.includes(themeId) && styles.languageCardActive,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`More themes — ${THEME_LIST.length} colours`}>
              <View style={[styles.themeSwatch, styles.moreSwatch]}>
                <SymbolView
                  name={{ ios: 'paintpalette.fill', android: 'palette', web: 'palette' }}
                  size={16}
                  tintColor={tc.accent}
                />
                <Text style={styles.moreSwatchText}>
                  {THEME_LIST.length - FEATURED_THEME_IDS.length} more
                </Text>
              </View>
              <Text style={styles.languageLabel}>All themes</Text>
              <Text style={styles.moreCount}>
                {FEATURED_THEME_IDS.includes(themeId)
                  ? `${THEME_LIST.length} colours`
                  : `${THEMES[themeId].label} ${autoTheme === 'auto' ? 'fallback' : 'active'}`}
              </Text>
            </PressableScale>
          </View>
          <Text style={styles.hint}>
            Auto follows each song&apos;s artwork across the whole app. The selected colour is the
            fallback when a cover has no readable colour.
          </Text>
        </SettingsGroup>
        ) : null}

        {shows('Playback') ? (
        <SettingsGroup title="Playback">
          <SettingsRow
            label={sleepLabel}
            icon={{ ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' }}
            onPress={() => setTimerVisible(true)}
          />
          <SettingsRow
            label="Listening stats"
            icon={{ ios: 'chart.bar.fill', android: 'insert_chart', web: 'insert_chart' }}
            onPress={() => router.push('/stats')}
          />
          <SettingsRow
            label="Autoplay related songs"
            icon={{ ios: 'infinity', android: 'all_inclusive', web: 'all_inclusive' }}
            onPress={toggleAutoplay}
            role="switch"
            checked={autoplay}
            trailing={
              <View pointerEvents="none">
                <Switch
                  value={autoplay}
                  trackColor={{ false: tc.surface3, true: tc.accent }}
                  thumbColor={tc.onAccent}
                  ios_backgroundColor={tc.surface3}
                />
              </View>
            }
          />
          <Text style={[styles.label, styles.labelSpaced]}>JioSaavn audio quality</Text>
          <View
            style={styles.languageGrid}
            accessibilityRole="radiogroup"
            accessibilityLabel="JioSaavn audio quality">
            {(
              [
                { code: '320', label: 'High', native: '320 kbps' },
                { code: '96', label: 'Data saver', native: '96 kbps' },
              ] as { code: AudioQuality; label: string; native: string }[]
            ).map((item) => (
              <PressableScale
                key={item.code}
                onPress={() => changeQuality(item.code)}
                style={[
                  styles.languageCard,
                  quality === item.code && styles.languageCardActive,
                ]}
                accessibilityRole="radio"
                accessibilityState={{ checked: quality === item.code }}>
                <Text style={styles.languageLabel}>{item.label}</Text>
                <Text style={styles.languageNative}>{item.native}</Text>
              </PressableScale>
            ))}
          </View>
          <Text style={styles.hint}>Applies to the next songs you play. YouTube streams are unaffected.</Text>
        </SettingsGroup>
        ) : null}

        {shows('Assistant') ? (
        <SettingsGroup title="Assistant">
          <SettingsRow
            label="AI providers & keys"
            icon={{ ios: 'key.fill', android: 'key', web: 'key' }}
            onPress={() => router.push('/api-keys')}
          />
          <SettingsRow
            label="Assistant persona"
            icon={{ ios: 'person.crop.circle', android: 'account_circle', web: 'account_circle' }}
            onPress={() => router.push('/persona')}
          />
          <SettingsRow
            label="AI Documents"
            icon={{ ios: 'doc.text.magnifyingglass', android: 'manage_search', web: 'manage_search' }}
            onPress={() => router.push('/ai-documents')}
          />
          <Text style={styles.hint}>
            Keys stay on this device. Persona shapes how the assistant replies.
          </Text>
        </SettingsGroup>
        ) : null}

        {shows('Data') ? (
        <SettingsGroup title="Data">
          <SettingsRow
            label="Clear search history"
            icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            onPress={clearHistory}
          />
          <SettingsRow
            label="Clear recently played"
            icon={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
            onPress={clearRecentlyPlayed}
          />
          <SettingsRow
            label="Memory notes"
            icon={{ ios: 'brain', android: 'psychology', web: 'psychology' }}
            onPress={() => router.push('/memory')}
          />
          <SettingsRow
            label="Share library"
            icon={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
            onPress={() => {
              void exportLibrary();
            }}
          />
          <StorageSettingsRow onPress={() => router.push('/cache')} />
          <SettingsRow
            label="Eeshara Nurse"
            icon={{ ios: 'waveform.path.ecg', android: 'monitor_heart', web: 'monitor_heart' }}
            onPress={() => router.push('/diagnostics')}
          />
          <SettingsRow
            label="Reset app"
            icon={{ ios: 'trash', android: 'delete', web: 'delete' }}
            tone="danger"
            onPress={resetApp}
          />
        </SettingsGroup>
        ) : null}

        {shows('About') ? (
        <SettingsGroup title="About">
          <Text style={styles.aboutRow}>Eeshara · version {Constants.expoConfig?.version ?? '1.0.0'}</Text>
          <Text style={styles.aboutBody}>
            Streams from JioSaavn and YouTube. No account, no ads — your library stays on this
            device. Pick any of {THEME_LIST.length} colour themes in Appearance.
          </Text>
          <Text style={styles.aboutBody}>
            Playback powered by Expo Audio. Lyrics from LRCLib, Genius, JioSaavn, Gaana and
            lyrics.ovh. Charts and search results belong to their respective owners.
          </Text>
          <SettingsRow
            label="Activity & messages"
            icon={{ ios: 'bubble.left.and.bubble.right', android: 'forum', web: 'forum' }}
            onPress={() => router.push('/activity')}
          />
          <SettingsRow
            label="App updates"
            icon={{ ios: 'arrow.triangle.2.circlepath', android: 'sync', web: 'sync' }}
            onPress={checkForUpdates}
          />
          <SettingsRow
            label="JioSaavn terms"
            icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
            onPress={() => WebBrowser.openBrowserAsync('https://www.jiosaavn.com/corporate/terms-of-use')}
          />
          <SettingsRow
            label="YouTube terms"
            icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
            onPress={() => WebBrowser.openBrowserAsync('https://www.youtube.com/t/terms')}
          />
        </SettingsGroup>
        ) : null}
      </ScrollView>

      <SleepTimerSheet visible={timerVisible} onClose={() => setTimerVisible(false)} />
    </SafeAreaView>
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
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  filterBlock: {
    gap: spacing.sm,
  },
  filterField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: control.touch,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  filterInput: {
    flex: 1,
    color: c.text,
    ...type.body,
  },
  filterChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentSoft,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  avatarLabel: {
    ...type.display,
    color: c.accent,
  },
  heroText: {
    flex: 1,
    gap: 1,
  },
  heroName: {
    ...type.title,
    color: c.text,
  },
  heroMeta: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  label: {
    ...type.caption,
    color: c.textSecondary,
  },
  labelSpaced: {
    marginTop: spacing.sm,
  },
  input: {
    height: control.md,
    borderRadius: radius.sm,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.body,
    paddingHorizontal: spacing.md,
  },
  autoThemeWrap: {
    marginBottom: spacing.sm,
  },
  languageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  languageCard: {
    flexGrow: 1,
    minWidth: '46%',
    minHeight: control.md,
    justifyContent: 'center',
    borderRadius: radius.md2,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  languageCardActive: {
    borderColor: c.accent,
    backgroundColor: c.accentSoft,
  },
  languageLabel: {
    ...type.bodySemiBold,
    color: c.text,
  },
  languageNative: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: 1,
  },
  themeSwatch: {
    height: 40,
    borderRadius: radius.sm,
    marginBottom: spacing.sm,
    alignSelf: 'stretch',
  },
  moreSwatch: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  moreSwatchText: {
    ...type.caption,
    color: c.accent,
  },
  moreCount: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: 1,
  },
  save: {
    minHeight: control.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  saveDisabled: {
    opacity: opacity.disabled,
  },
  saveLabel: {
    ...type.button,
    color: c.onAccent,
  },
  hint: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  hintWarning: {
    color: c.warning,
  },
  aboutRow: {
    ...type.bodyMedium,
    color: c.text,
  },
  aboutBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="settings" />;
}
