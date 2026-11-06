import Constants from 'expo-constants';
import { router } from 'expo-router';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import * as Updates from 'expo-updates';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
    ScrollView,
    Share,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SleepTimerSheet } from '@/components/home/sleep-timer-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import {
    colors,
    control,
    icon as iconSize,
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
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function RowButton({
  label,
  icon,
  tone = 'neutral',
  onPress,
  role = 'button',
  checked,
  trailing,
}: {
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
  tone?: 'neutral' | 'danger';
  onPress: () => void;
  /** `switch` rows announce on/off state instead of pretending to navigate. */
  role?: 'button' | 'switch' | 'link';
  checked?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      style={[styles.rowButton, tone === 'danger' && styles.rowButtonDanger]}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={role === 'switch' ? { checked } : undefined}>
      <SymbolView
        name={icon}
        size={iconSize.sm}
        tintColor={tone === 'danger' ? colors.danger : colors.accent}
      />
      <Text style={[styles.rowLabel, tone === 'danger' && styles.rowLabelDanger]}>{label}</Text>
      {trailing ?? (
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={iconSize.sm}
          tintColor={colors.textSecondary}
        />
      )}
    </PressableScale>
  );
}

export default function SettingsScreen() {
  const player = usePlayerActions();
  const playerQueue = usePlayerQueue();
  const favorites = useFavorites();
  const playlists = useSavedPlaylists();
  const downloads = useDownloads();
  const playStats = usePlayStats();
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<LanguageCode | null>(null);
  const [country, setCountry] = useState<CountryCode | null>(null);
  const [quality, setQuality] = useState<AudioQuality>('320');
  const [autoplay, setAutoplayState] = useState(getAutoplay());
  const [timerVisible, setTimerVisible] = useState(false);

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
    });
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/home');
  }, []);

  const save = async () => {
    if (!language || !country || name.trim().length === 0) return;
    try {
      await savePreferences(name.trim(), language, country);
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
    if (!Updates.isEnabled) {
      toast('Updates are available in the installed app, not the dev build');
      return;
    }
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        toast('You are on the latest version');
        return;
      }
      const fetched = await Updates.fetchUpdateAsync();
      if (!fetched.isNew) {
        toast('You are on the latest version');
        return;
      }
      const restart = await confirm({
        title: 'Update ready',
        message: 'Restart Eeshara to apply the update?',
        confirmLabel: 'Restart',
        cancelLabel: 'Later',
      });
      if (!restart) return;
      Updates.reloadAsync().catch(() => toast('Could not restart'));
    } catch {
      toast('Could not check for updates');
    }
  };

  const resetApp = async () => {
    const ok = await confirm({
      title: 'Reset app?',
      message:
        'This erases your name, language, region, search history, play history and favorites. You will go through setup again.',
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

        <Card title="Profile">
          <Text style={styles.label}>Your name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Your name"
            placeholderTextColor={colors.textSecondary}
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
            disabled={!language || !country || name.trim().length === 0}
            haptic={false}
            style={[
              styles.save,
              (!language || !country || name.trim().length === 0) && styles.saveDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Save profile">
            <Text style={styles.saveLabel}>Save changes</Text>
          </PressableScale>
          <Text style={styles.hint}>
            Your language decides which playlists the home page builds. Your region tunes which
            songs are available.
          </Text>
        </Card>

        <Card title="Playback">
          <RowButton
            label={sleepLabel}
            icon={{ ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' }}
            onPress={() => setTimerVisible(true)}
          />
          <RowButton
            label="Listening stats"
            icon={{ ios: 'chart.bar.fill', android: 'insert_chart', web: 'insert_chart' }}
            onPress={() => router.push('/stats')}
          />
          <RowButton
            label="Autoplay related songs"
            icon={{ ios: 'infinity', android: 'all_inclusive', web: 'all_inclusive' }}
            onPress={toggleAutoplay}
            role="switch"
            checked={autoplay}
            trailing={
              <View pointerEvents="none">
                <Switch
                  value={autoplay}
                  trackColor={{ false: colors.surface3, true: colors.accent }}
                  thumbColor={colors.onAccent}
                  ios_backgroundColor={colors.surface3}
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
        </Card>

        <Card title="Assistant">
          <RowButton
            label="AI providers & keys"
            icon={{ ios: 'key.fill', android: 'key', web: 'key' }}
            onPress={() => router.push('/api-keys')}
          />
          <RowButton
            label="Assistant persona"
            icon={{ ios: 'person.crop.circle', android: 'account_circle', web: 'account_circle' }}
            onPress={() => router.push('/persona')}
          />
          <Text style={styles.hint}>
            Keys stay on this device. Persona shapes how the assistant replies.
          </Text>
        </Card>

        <Card title="Data">
          <RowButton
            label="Clear search history"
            icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            onPress={clearHistory}
          />
          <RowButton
            label="Clear recently played"
            icon={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
            onPress={clearRecentlyPlayed}
          />
          <RowButton
            label="Memory notes"
            icon={{ ios: 'brain', android: 'psychology', web: 'psychology' }}
            onPress={() => router.push('/memory')}
          />
          <RowButton
            label="Share library"
            icon={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
            onPress={() => {
              void exportLibrary();
            }}
          />
          <RowButton
            label="Caches & memory"
            icon={{ ios: 'archivebox.fill', android: 'storage', web: 'storage' }}
            onPress={() => router.push('/cache')}
          />
          <RowButton
            label="Reset app"
            icon={{ ios: 'trash', android: 'delete', web: 'delete' }}
            tone="danger"
            onPress={resetApp}
          />
        </Card>

        <Card title="About">
          <Text style={styles.aboutRow}>Music · version {Constants.expoConfig?.version ?? '1.0.0'}</Text>
          <Text style={styles.aboutBody}>
            Streams from JioSaavn and YouTube. No account, no ads — your library stays on this
            device. Dark theme only.
          </Text>
          <Text style={styles.aboutBody}>
            Playback powered by Expo Audio. Lyrics by JioSaavn. Charts and search results belong to
            their respective owners.
          </Text>
          <RowButton
            label="Check for updates"
            icon={{ ios: 'arrow.triangle.2.circlepath', android: 'sync', web: 'sync' }}
            onPress={checkForUpdates}
          />
          <RowButton
            label="JioSaavn terms"
            icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
            onPress={() => WebBrowser.openBrowserAsync('https://www.jiosaavn.com/corporate/terms-of-use')}
          />
          <RowButton
            label="YouTube terms"
            icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
            onPress={() => WebBrowser.openBrowserAsync('https://www.youtube.com/t/terms')}
          />
        </Card>
      </ScrollView>

      <SleepTimerSheet visible={timerVisible} onClose={() => setTimerVisible(false)} />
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
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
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
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  avatarLabel: {
    ...type.display,
    color: colors.accent,
  },
  heroText: {
    flex: 1,
    gap: 1,
  },
  heroName: {
    ...type.title,
    color: colors.text,
  },
  heroMeta: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  card: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  cardTitle: {
    ...type.title,
    color: colors.text,
    marginBottom: spacing.xs,
  },
  label: {
    ...type.caption,
    color: colors.textSecondary,
  },
  labelSpaced: {
    marginTop: spacing.sm,
  },
  input: {
    height: control.md,
    borderRadius: radius.sm,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    color: colors.text,
    ...type.body,
    paddingHorizontal: spacing.md,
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
    borderRadius: radius.sm,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  languageCardActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  languageLabel: {
    ...type.bodySemiBold,
    color: colors.text,
  },
  languageNative: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: 1,
  },
  save: {
    minHeight: control.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  saveDisabled: {
    opacity: opacity.disabled,
  },
  saveLabel: {
    ...type.button,
    color: colors.accentInk,
  },
  hint: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  rowButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: control.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  rowButtonDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
  },
  rowLabel: {
    ...type.bodyMedium,
    color: colors.text,
    flex: 1,
  },
  rowLabelDanger: {
    color: colors.danger,
  },
  aboutRow: {
    ...type.bodyMedium,
    color: colors.text,
  },
  aboutBody: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
});
