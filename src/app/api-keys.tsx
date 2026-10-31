import { BlurView, BlurTargetView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import {
  Dimensions,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { ProviderCard } from '@/components/provider-card';
import { colors, fonts, radius, shadow, spacing, type } from '@/constants/tokens';
import {
  BACKUP_KEY_PROVIDERS,
  PROVIDERS,
  getAllApiKeys,
  getBackupKeys,
  saveApiKey,
  saveBackupKey,
  supportsBackupKeys,
  type BackupProviderId,
  type Provider,
  type ProviderId,
} from '@/state/api-keys';

type ProviderValues = Record<ProviderId, string>;
type ProviderFlags = Record<ProviderId, boolean>;
type BackupValues = Record<BackupProviderId, string[]>;
type BackupFlags = Record<BackupProviderId, boolean[]>;

const EMPTY_VALUES: ProviderValues = { gemini: '', nvidia: '' };
const EMPTY_FLAGS: ProviderFlags = { gemini: false, nvidia: false };
const EMPTY_BACKUP_VALUES: BackupValues = {
  gemini: ['', '', '', ''],
  nvidia: ['', '', '', ''],
};
const EMPTY_BACKUP_REVEALED: BackupFlags = {
  gemini: [false, false, false, false],
  nvidia: [false, false, false, false],
};

const PROVIDER_ICONS: Record<
  ProviderId,
  { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol }
> = {
  gemini: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  nvidia: { ios: 'cpu', android: 'memory', web: 'memory' },
};

/** One short paragraph per card: what it is for and how to get the key. */
const PROVIDER_SUMMARIES: Record<ProviderId, string> = {
  gemini:
    'Fast free replies with music + web tools. Create a key in Google AI Studio → API Keys; it starts with AIza.',
  nvidia:
    'Text-only free tier with Nemotron 3.5 Lightning. Create a key on NVIDIA Build → API Keys; it starts with nvapi-.',
};

/** Sign-up wording differs between the two providers. */
const PROVIDER_STEPS: Record<ProviderId, { signup: string; create: string }> = {
  gemini: {
    signup: 'Sign up with your Google account',
    create: 'Create API key and copy the API key (keep no expiration)',
  },
  nvidia: {
    signup: 'Sign in with your NVIDIA account',
    create: 'Create an API key and copy it (it starts with nvapi-)',
  },
};

const LINK_ICON: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol } = {
  ios: 'arrow.up.right',
  android: 'open_in_new',
  web: 'open_in_new',
};

/** Debounce before an edited key is written to SecureStore. */
const SAVE_DELAY_MS = 700;

/**
 * BYOK setup: one centered provider card per page. Each card holds the
 * provider title, how to get the key, the direct link and the key field.
 */
export default function ApiKeysScreen() {
  const blurTargetRef = useRef<View | null>(null);
  const [keys, setKeys] = useState<ProviderValues>(EMPTY_VALUES);
  const [saved, setSaved] = useState<ProviderFlags>(EMPTY_FLAGS);
  const [revealed, setRevealed] = useState<ProviderFlags>(EMPTY_FLAGS);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [extraKeys, setExtraKeys] = useState<BackupValues>(EMPTY_BACKUP_VALUES);
  const [extraRevealed, setExtraRevealed] =
    useState<BackupFlags>(EMPTY_BACKUP_REVEALED);
  const [activeProvider, setActiveProvider] = useState(0);
  const [tallestCard, setTallestCard] = useState(0);
  const [carouselHeight, setCarouselHeight] = useState(0);
  const { width: windowWidth } = useWindowDimensions();
  const carouselRef = useRef<ScrollView | null>(null);
  const pageScrollRef = useRef<ScrollView | null>(null);
  const previousWindowWidth = useRef(windowWidth);
  const cardHeightsRef = useRef<Partial<Record<ProviderId, number>>>({});
  // One card fills the screen, centered, with even side margins. The 600 cap
  // keeps it readable on tablets without stretching the fields edge to edge.
  const cardWidth = Math.min(windowWidth - spacing.lg * 2, 600);
  const saveTimers = useRef(new Map<ProviderId, ReturnType<typeof setTimeout>>());
  const extraSaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const keysRef = useRef(keys);
  const extraKeysRef = useRef<BackupValues>(EMPTY_BACKUP_VALUES);
  // The unmount flush must never write the initial empty state over saved
  // values, so it only runs after each read has completed.
  const keysLoadedRef = useRef(false);
  const extraKeysLoadedRef = useRef<Record<BackupProviderId, boolean>>({
    gemini: false,
    nvidia: false,
  });

  useEffect(() => {
    keysRef.current = keys;
  }, [keys]);

  useEffect(() => {
    let cancelled = false;
    getAllApiKeys()
      .then((stored) => {
        if (cancelled) return;
        const nextValues = { ...EMPTY_VALUES };
        const nextSaved = { ...EMPTY_FLAGS };
        for (const provider of PROVIDERS) {
          const value = stored[provider.id] ?? '';
          nextValues[provider.id] = value;
          nextSaved[provider.id] = value.length > 0;
        }
        keysRef.current = nextValues;
        keysLoadedRef.current = true;
        setKeys(nextValues);
        setSaved(nextSaved);
      })
      .catch(() => {
        // A failed read leaves the fields empty; the user can paste again.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      BACKUP_KEY_PROVIDERS.map(async (id) => [id, await getBackupKeys(id)] as const),
    )
      .then((entries) => {
        if (cancelled) return;
        const next = { ...EMPTY_BACKUP_VALUES };
        const loaded: Record<BackupProviderId, boolean> = {
          gemini: false,
          nvidia: false,
        };
        for (const [id, stored] of entries) {
          next[id] = stored.map((value) => value ?? '');
          loaded[id] = true;
        }
        extraKeysRef.current = next;
        extraKeysLoadedRef.current = loaded;
        setExtraKeys(next);
      })
      .catch(() => {
        // A failed read leaves the boxes empty; the user can paste again.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const apply = (event: {
      endCoordinates?: { height?: number; screenY?: number };
    }) => {
      const height = event.endCoordinates?.height ?? 0;
      const screenY = event.endCoordinates?.screenY;
      const derived =
        height > 0
          ? height
          : screenY != null
            ? Math.max(0, Dimensions.get('window').height - screenY)
            : 0;
      setKeyboardHeight(derived);
    };
    const show = Keyboard.addListener('keyboardDidShow', apply);
    const willShow = Keyboard.addListener('keyboardWillShow', apply);
    const handleKeyboardHide = () => {
      setKeyboardHeight(0);
      pageScrollRef.current?.scrollTo({ y: 0, animated: false });
    };
    const hide = Keyboard.addListener('keyboardDidHide', handleKeyboardHide);
    const willHide = Keyboard.addListener('keyboardWillHide', handleKeyboardHide);
    return () => {
      show.remove();
      willShow.remove();
      hide.remove();
      willHide.remove();
    };
  }, []);

  // Rotation changes the page width; keep the active provider centered instead
  // of leaving the carousel between two pages.
  useEffect(() => {
    if (previousWindowWidth.current === windowWidth) return;
    previousWindowWidth.current = windowWidth;
    carouselRef.current?.scrollTo({ x: activeProvider * windowWidth, animated: false });
  }, [activeProvider, windowWidth]);

  useEffect(() => {
    const timers = saveTimers.current;
    const extraTimers = extraSaveTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      for (const timer of extraTimers.values()) clearTimeout(timer);
      extraTimers.clear();
      // Gesture/hardware back unmounts before the debounce fires, so write the
      // latest edits here — a pasted key must never be lost on the way out.
      // Skip providers whose initial read never finished, or the empty
      // placeholder state would erase a saved key.
      if (keysLoadedRef.current) {
        for (const provider of PROVIDERS) {
          saveApiKey(provider.id, keysRef.current[provider.id]).catch(() => undefined);
        }
      }
      for (const provider of BACKUP_KEY_PROVIDERS) {
        if (!extraKeysLoadedRef.current[provider]) continue;
        extraKeysRef.current[provider].forEach((key, index) => {
          saveBackupKey(provider, index + 2, key).catch(() => undefined);
        });
      }
    };
  }, []);

  const persist = (id: ProviderId, value: string) => {
    saveApiKey(id, value)
      .then(() => setSaved((previous) => ({ ...previous, [id]: value.trim().length > 0 })))
      .catch(() => setSaved((previous) => ({ ...previous, [id]: false })));
  };

  const flushSave = (id: ProviderId) => {
    const pending = saveTimers.current.get(id);
    if (pending) {
      clearTimeout(pending);
      saveTimers.current.delete(id);
    }
    persist(id, keys[id]);
  };

  const handleKeyChange = (id: ProviderId, value: string) => {
    setKeys((previous) => ({ ...previous, [id]: value }));
    setSaved((previous) => ({ ...previous, [id]: false }));
    const pending = saveTimers.current.get(id);
    if (pending) clearTimeout(pending);
    saveTimers.current.set(
      id,
      setTimeout(() => {
        saveTimers.current.delete(id);
        persist(id, value);
      }, SAVE_DELAY_MS),
    );
  };

  const toggleReveal = (id: ProviderId) => {
    setRevealed((previous) => ({ ...previous, [id]: !previous[id] }));
  };

  const extraTimerKey = (provider: BackupProviderId, index: number) =>
    `${provider}:${index}`;

  const persistExtra = (provider: BackupProviderId, index: number, value: string) => {
    saveBackupKey(provider, index + 2, value).catch(() => undefined);
  };

  const flushExtraSave = (provider: BackupProviderId, index: number) => {
    const timerKey = extraTimerKey(provider, index);
    const pending = extraSaveTimers.current.get(timerKey);
    if (pending) {
      clearTimeout(pending);
      extraSaveTimers.current.delete(timerKey);
    }
    persistExtra(provider, index, extraKeysRef.current[provider][index] ?? '');
  };

  const handleExtraKeyChange = (
    provider: BackupProviderId,
    index: number,
    value: string,
  ) => {
    const next: BackupValues = {
      ...extraKeysRef.current,
      [provider]: [...extraKeysRef.current[provider]],
    };
    next[provider][index] = value;
    // Keep the ref ahead of the render so a blur in the same tick flushes the
    // value that was just typed.
    extraKeysRef.current = next;
    setExtraKeys(next);
    const timerKey = extraTimerKey(provider, index);
    const pending = extraSaveTimers.current.get(timerKey);
    if (pending) clearTimeout(pending);
    extraSaveTimers.current.set(
      timerKey,
      setTimeout(() => {
        extraSaveTimers.current.delete(timerKey);
        persistExtra(provider, index, value);
      }, SAVE_DELAY_MS),
    );
  };

  const toggleExtraReveal = (provider: BackupProviderId, index: number) => {
    setExtraRevealed((previous) => {
      const next = [...previous[provider]];
      next[index] = !next[index];
      const updated: BackupFlags = { ...previous, [provider]: next };
      return updated;
    });
  };

  const scrollToProvider = (index: number) => {
    Keyboard.dismiss();
    setActiveProvider(index);
    carouselRef.current?.scrollTo({ x: index * windowWidth, animated: true });
  };

  const handleCarouselScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(event.nativeEvent.contentOffset.x / windowWidth);
    const next = Math.max(0, Math.min(PROVIDERS.length - 1, index));
    setActiveProvider((current) => (current === next ? current : next));
  };

  /** Keep every card as tall as the tallest so the pager stays attached to
   *  the bottom of the box on every provider. */
  const handleCardLayout = (id: ProviderId, height: number) => {
    cardHeightsRef.current[id] = height;
    const tallest = Math.max(
      ...PROVIDERS.map((provider) => cardHeightsRef.current[provider.id] ?? 0),
    );
    setTallestCard((current) => (tallest > current ? tallest : current));
  };

  const openKeyPage = (url: string) => {
    WebBrowser.openBrowserAsync(url).catch(() => {
      // No browser available — the URL is still visible in the link label.
    });
  };

  const providerKeyUrl = (provider: Provider): string => provider.keyUrl;

  const handleBack = () => {
    for (const provider of PROVIDERS) {
      const pending = saveTimers.current.get(provider.id);
      if (pending) {
        clearTimeout(pending);
        saveTimers.current.delete(provider.id);
      }
      persist(provider.id, keys[provider.id]);
    }
    for (const provider of BACKUP_KEY_PROVIDERS) {
      if (!extraKeysLoadedRef.current[provider]) continue;
      extraKeysRef.current[provider].forEach((_, index) =>
        flushExtraSave(provider, index),
      );
    }
    router.back();
  };

  /** A provider is ready when any of its saved keys is filled. */
  const providerReady = (provider: Provider): boolean =>
    (saved[provider.id] && keys[provider.id].trim().length > 0) ||
    extraKeys[provider.id].some((key) => key.trim().length > 0);

  const readyCount = PROVIDERS.filter(providerReady).length;
  const cardMinHeight = Math.max(carouselHeight, tallestCard);

  /** The four backup boxes for a provider card. */
  const renderBackupSection = (provider: BackupProviderId) => {
    const backupKeys = extraKeys[provider];
    const backupRevealed = extraRevealed[provider];
    return (
      <>
        <View style={styles.stepsDivider} />
        <View style={styles.backupHeader}>
          <Text style={styles.backupHeading}>Backup</Text>
          <Text style={styles.backupDescription}>
            Hi friends, I am Harsha. These four boxes are the backup API keys. When you
            reach your limits, the app will automatically use these API keys for
            non-stop chatting. I hope you understand. Enjoy your mood, guys. Take care.
          </Text>
        </View>
        <View style={styles.extraKeys}>
          {backupKeys.map((extraKey, index) => (
            <View key={index}>
              <Text style={styles.extraKeyTitle}>API key {index + 2}</Text>
              <View style={[styles.keyRow, styles.extraKeyRow]}>
                <TextInput
                  style={[styles.keyInput, styles.extraKeyInput]}
                  value={extraKey}
                  onChangeText={(next) => handleExtraKeyChange(provider, index, next)}
                  onBlur={() => flushExtraSave(provider, index)}
                  onSubmitEditing={() => flushExtraSave(provider, index)}
                  placeholder="Paste here"
                  placeholderTextColor={colors.textSecondary}
                  secureTextEntry={!backupRevealed[index]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  spellCheck={false}
                  accessibilityLabel={`API key ${index + 2}`}
                />
                <PressableScale
                  onPress={() => toggleExtraReveal(provider, index)}
                  haptic={false}
                  hitSlop={8}
                  style={styles.revealButton}
                  accessibilityRole="button"
                  accessibilityLabel={
                    backupRevealed[index]
                      ? `Hide API key ${index + 2}`
                      : `Show API key ${index + 2}`
                  }>
                  <SymbolView
                    name={
                      backupRevealed[index]
                        ? {
                            ios: 'eye.slash.fill',
                            android: 'visibility_off',
                            web: 'visibility_off',
                          }
                        : {
                            ios: 'eye.fill',
                            android: 'visibility',
                            web: 'visibility',
                          }
                    }
                    size={17}
                    tintColor={colors.textSecondary}
                  />
                </PressableScale>
              </View>
            </View>
          ))}
        </View>
      </>
    );
  };

  /** The numbered setup timeline and paste box for a provider card. */
  const renderStepsSection = (provider: Provider) => {
    const value = keys[provider.id];
    const isRevealed = revealed[provider.id];
    const link = providerKeyUrl(provider);
    const steps = PROVIDER_STEPS[provider.id];
    const backupProvider = supportsBackupKeys(provider.id) ? provider.id : null;
    return (
      <>
        <Text style={styles.stepsHeading}>Steps to get API key</Text>

        <View style={styles.stepsList}>
          <View style={styles.stepRail} />

          <View style={styles.stepRow}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>1</Text>
            </View>
            <View style={styles.stepContent}>
              <View style={styles.stepLine}>
                <Text style={styles.stepTitle}>Open the link</Text>
                <PressableScale
                  onPress={() => openKeyPage(link)}
                  haptic={false}
                  hitSlop={6}
                  style={styles.stepLink}
                  accessibilityRole="link"
                  accessibilityLabel={`Open ${provider.name} key page`}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="middle"
                    style={styles.stepLinkText}>
                    {link.replace(/^https?:\/\//, '')}
                  </Text>
                  <SymbolView name={LINK_ICON} size={11} tintColor={colors.accent} />
                </PressableScale>
              </View>
            </View>
          </View>

          <View style={styles.stepRow}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>2</Text>
            </View>
            <View style={styles.stepContent}>
              <Text style={styles.stepTitle}>{steps.signup}</Text>
            </View>
          </View>

          <View style={styles.stepRow}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>3</Text>
            </View>
            <View style={styles.stepContent}>
              <Text style={styles.stepTitle}>{steps.create}</Text>
            </View>
          </View>

          <View style={styles.stepRow}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepBadgeText}>4</Text>
            </View>
            <View style={styles.stepContent}>
              <Text style={styles.stepTitle}>Paste the API key in this box</Text>
            </View>
          </View>
        </View>

        <View style={styles.stepInputWrap}>
          <View style={styles.keyRow}>
            <TextInput
              style={[styles.keyInput, styles.compactKeyInput]}
              value={value}
              onChangeText={(next) => handleKeyChange(provider.id, next)}
              onBlur={() => flushSave(provider.id)}
              onSubmitEditing={() => flushSave(provider.id)}
              placeholder="Paste here"
              placeholderTextColor={colors.textSecondary}
              secureTextEntry={!isRevealed}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              accessibilityLabel={`${provider.name} API key`}
            />
            <PressableScale
              onPress={() => toggleReveal(provider.id)}
              haptic={false}
              hitSlop={8}
              style={styles.revealButton}
              accessibilityRole="button"
              accessibilityLabel={
                isRevealed
                  ? `Hide ${provider.name} API key`
                  : `Show ${provider.name} API key`
              }>
              <SymbolView
                name={
                  isRevealed
                    ? {
                        ios: 'eye.slash.fill',
                        android: 'visibility_off',
                        web: 'visibility_off',
                      }
                    : {
                        ios: 'eye.fill',
                        android: 'visibility',
                        web: 'visibility',
                      }
                }
                size={17}
                tintColor={colors.textSecondary}
              />
            </PressableScale>
          </View>
        </View>

        {backupProvider && renderBackupSection(backupProvider)}
      </>
    );
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <BlurTargetView
        ref={blurTargetRef}
        style={StyleSheet.absoluteFill}
        pointerEvents="none">
        <View style={[StyleSheet.absoluteFill, styles.backdrop]}>
          <LinearGradient
            colors={[colors.ambientVioletSoft, 'rgba(67, 56, 202, 0)']}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={[styles.glowBand, styles.violetBand]}
          />
          <LinearGradient
            colors={['rgba(51, 217, 232, 0)', colors.accentFaint]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={[styles.glowBand, styles.cyanBand]}
          />
        </View>
      </BlurTargetView>

      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <PressableScale
            onPress={handleBack}
            hitSlop={10}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Go back">
            <SymbolView
              name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
              size={20}
              tintColor={colors.text}
            />
          </PressableScale>
          <View style={styles.headerText}>
            <Text style={styles.title}>API keys</Text>
            <Text style={styles.subtitle}>Two providers. Keys never leave this device.</Text>
          </View>
        </View>

        <ScrollView
          ref={pageScrollRef}
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: spacing.sm + keyboardHeight },
          ]}
          scrollEnabled={keyboardHeight > 0}
          bounces={false}
          overScrollMode="never"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}>
          <View style={styles.readinessRow}>
            <Text style={styles.sectionLabel}>AI providers</Text>
            <View style={styles.readinessRight}>
              <View style={styles.readinessDots}>
                {PROVIDERS.map((provider) => (
                  <View
                    key={provider.id}
                    style={[styles.readinessDot, providerReady(provider) && styles.readinessDotOn]}
                  />
                ))}
              </View>
              <Text style={styles.readinessText}>
                {readyCount} of {PROVIDERS.length} ready
              </Text>
            </View>
          </View>

          <ScrollView
            ref={carouselRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            keyboardDismissMode="on-drag"
            snapToInterval={windowWidth}
            snapToAlignment="start"
            onMomentumScrollEnd={handleCarouselScroll}
            onLayout={(event) => setCarouselHeight(event.nativeEvent.layout.height)}
            style={[styles.cardsScroll, tallestCard > 0 && { minHeight: tallestCard }]}>
            {PROVIDERS.map((provider, index) => {
              const value = keys[provider.id];
              const backupProvider = supportsBackupKeys(provider.id) ? provider.id : null;
              const isRevealed = revealed[provider.id];
              const ready = providerReady(provider);
              const status = ready ? 'Saved' : value.trim() ? 'Unsaved' : 'Not set';
              const link = providerKeyUrl(provider);

              return (
                <ProviderCard
                  key={provider.id}
                  index={index}
                  pageWidth={windowWidth}
                  width={cardWidth}>
                  <View style={styles.cardGlow}>
                    <View
                      style={[styles.card, cardMinHeight > 0 && { minHeight: cardMinHeight }]}>
                      <BlurView
                        blurTarget={blurTargetRef}
                        blurMethod="dimezisBlurViewSdk31Plus"
                        blurReductionFactor={2}
                        intensity={50}
                        tint="dark"
                        style={StyleSheet.absoluteFill}
                      />
                      <LinearGradient
                        pointerEvents="none"
                        colors={[colors.glass, 'rgba(255, 255, 255, 0)']}
                        start={{ x: 0.5, y: 0 }}
                        end={{ x: 0.5, y: 1 }}
                        style={styles.cardSheen}
                      />

                      <View
                        style={[styles.cardInner, backupProvider && styles.backupCardInner]}
                        onLayout={(event) =>
                          handleCardLayout(provider.id, event.nativeEvent.layout.height + 2)
                        }>
                        <View style={styles.providerHead}>
                          <View style={styles.providerBadge}>
                            <SymbolView
                              name={PROVIDER_ICONS[provider.id]}
                              size={15}
                              tintColor={colors.accent}
                            />
                          </View>
                          <Text style={styles.providerName}>{provider.name}</Text>
                          {backupProvider ? (
                            <PressableScale
                              onPress={() => {
                                flushSave(provider.id);
                                if (extraKeysLoadedRef.current[backupProvider]) {
                                  extraKeysRef.current[backupProvider].forEach((_, index) =>
                                    flushExtraSave(backupProvider, index),
                                  );
                                }
                              }}
                              hitSlop={6}
                              style={styles.headerSave}
                              accessibilityRole="button"
                              accessibilityLabel={`Save ${provider.name} API key`}>
                              <Text style={styles.headerSaveLabel}>Save</Text>
                            </PressableScale>
                          ) : (
                            <View style={[styles.statusPill, ready && styles.statusPillOn]}>
                              <Text
                                style={[
                                  styles.providerStatus,
                                  ready && styles.providerStatusOn,
                                ]}>
                                {status}
                              </Text>
                            </View>
                          )}
                        </View>

                        {supportsBackupKeys(provider.id) && renderStepsSection(provider)}

                        {!supportsBackupKeys(provider.id) && (
                          <>
                            <Text style={styles.providerSummary}>
                              {PROVIDER_SUMMARIES[provider.id]}
                            </Text>

                            <PressableScale
                              onPress={() => openKeyPage(link)}
                              haptic={false}
                              hitSlop={6}
                              style={styles.linkRow}
                              accessibilityRole="link"
                              accessibilityLabel={`Open ${provider.name} key page`}>
                              <Text
                                numberOfLines={1}
                                ellipsizeMode="middle"
                                style={styles.keyLinkText}>
                                {link.replace(/^https?:\/\//, '')}
                              </Text>
                              <SymbolView name={LINK_ICON} size={11} tintColor={colors.accent} />
                            </PressableScale>

                            <Text style={styles.fieldLabel}>API key</Text>
                            <View style={styles.keyRow}>
                              <TextInput
                                style={styles.keyInput}
                                value={value}
                                onChangeText={(next) => handleKeyChange(provider.id, next)}
                                onBlur={() => flushSave(provider.id)}
                                onSubmitEditing={() => flushSave(provider.id)}
                                placeholder={provider.placeholder}
                                placeholderTextColor={colors.textSecondary}
                                secureTextEntry={!isRevealed}
                                autoCapitalize="none"
                                autoCorrect={false}
                                autoComplete="off"
                                spellCheck={false}
                                accessibilityLabel={`${provider.name} API key`}
                              />
                              <PressableScale
                                onPress={() => toggleReveal(provider.id)}
                                haptic={false}
                                hitSlop={8}
                                style={styles.revealButton}
                                accessibilityRole="button"
                                accessibilityLabel={
                                  isRevealed
                                    ? `Hide ${provider.name} API key`
                                    : `Show ${provider.name} API key`
                                }>
                                <SymbolView
                                  name={
                                    isRevealed
                                      ? {
                                          ios: 'eye.slash.fill',
                                          android: 'visibility_off',
                                          web: 'visibility_off',
                                        }
                                      : { ios: 'eye.fill', android: 'visibility', web: 'visibility' }
                                  }
                                  size={17}
                                  tintColor={colors.textSecondary}
                                />
                              </PressableScale>
                            </View>
                          </>
                        )}
                      </View>
                    </View>
                  </View>
                </ProviderCard>
              );
            })}
          </ScrollView>

          <View style={styles.pager}>
            {PROVIDERS.map((provider, index) => (
              <PressableScale
                key={provider.id}
                onPress={() => scrollToProvider(index)}
                haptic={false}
                hitSlop={8}
                style={styles.pagerButton}
                accessibilityRole="button"
                accessibilityLabel={`Show ${provider.name} settings`}
                accessibilityState={{ selected: index === activeProvider }}>
                <View
                  style={[styles.pagerDot, index === activeProvider && styles.pagerDotActive]}
                />
              </PressableScale>
            ))}
          </View>

          <Text style={styles.caption}>
            Chat starts with Gemini Auto; NVIDIA is a text-only alternative.
          </Text>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  glowBand: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  backdrop: {
    backgroundColor: colors.bg,
  },
  violetBand: {
    top: 0,
    height: 380,
  },
  cyanBand: {
    bottom: 0,
    height: 420,
  },
  safe: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
  },
  headerText: {
    flex: 1,
  },
  title: {
    ...type.displayLg,
    color: colors.text,
  },
  subtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: 2,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  scroll: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
  },
  readinessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
    paddingHorizontal: spacing.xs,
  },
  sectionLabel: {
    ...type.label,
    color: colors.textSecondary,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  readinessRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  readinessDots: {
    flexDirection: 'row',
    gap: 5,
  },
  readinessDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.hairlineSoft,
  },
  readinessDotOn: {
    backgroundColor: colors.accent,
  },
  readinessText: {
    ...type.label,
    color: colors.textSecondary,
  },
  cardsScroll: {
    flex: 1,
    marginHorizontal: -spacing.lg,
  },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.lg,
  },
  pagerButton: {
    width: 18,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.hairlineSoft,
  },
  pagerDotActive: {
    width: 14,
    backgroundColor: colors.accent,
  },
  cardGlow: {
    borderRadius: radius.xl,
    ...shadow.cardGlow,
  },
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.accentLine,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  cardSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 72,
  },
  cardInner: {
    padding: spacing.lg,
  },
  backupCardInner: {
    padding: 8,
  },
  providerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  providerBadge: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  providerName: {
    ...type.heading,
    color: colors.text,
    flex: 1,
  },
  stepsHeading: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
    marginTop: spacing.xs,
  },
  stepsList: {
    marginTop: spacing.xs,
    gap: 4,
    position: 'relative',
  },
  stepRail: {
    position: 'absolute',
    left: 10.5,
    top: 11,
    bottom: 11,
    width: 1,
    backgroundColor: colors.accentLine,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  stepBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accentLine,
    backgroundColor: colors.surface,
  },
  stepBadgeText: {
    ...type.label,
    fontSize: 10,
    color: colors.accent,
  },
  stepContent: {
    flex: 1,
    minWidth: 0,
  },
  stepTitle: {
    ...type.body,
    color: colors.text,
    flexShrink: 1,
  },
  stepLine: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: spacing.xs,
  },
  stepLink: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
    gap: 5,
  },
  stepLinkText: {
    ...type.bodySm,
    color: colors.accent,
    flexShrink: 1,
  },
  stepInputWrap: {
    marginTop: 4,
    marginLeft: 28,
  },
  compactKeyInput: {
    height: 36,
  },
  stepsDivider: {
    height: 1,
    marginTop: 4,
    backgroundColor: colors.hairlineSoft,
  },
  backupHeader: {
    marginTop: 4,
    alignItems: 'center',
  },
  backupHeading: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
    textAlign: 'center',
  },
  backupDescription: {
    ...type.bodySm,
    fontSize: 11,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 15,
    marginTop: 2,
  },
  extraKeys: {
    marginTop: 4,
    gap: 4,
  },
  extraKeyTitle: {
    ...type.label,
    fontSize: 10,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.textSecondary,
    marginBottom: 0,
  },
  extraKeyRow: {
    paddingRight: spacing.xs,
  },
  extraKeyInput: {
    height: 34,
    fontSize: 12,
  },
  headerSave: {
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  headerSaveLabel: {
    ...type.label,
    fontSize: 10,
    color: colors.accentInk,
  },
  statusPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    backgroundColor: colors.glass,
  },
  statusPillOn: {
    borderColor: colors.accentLine,
    backgroundColor: colors.accentSoft,
  },
  providerStatus: {
    ...type.label,
    fontSize: 10,
    color: colors.textSecondary,
  },
  providerStatusOn: {
    color: colors.accent,
  },
  providerSummary: {
    ...type.bodySm,
    color: colors.textSecondary,
    lineHeight: 19,
    marginTop: spacing.xs,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    marginTop: spacing.md,
    maxWidth: '100%',
  },
  keyLinkText: {
    ...type.label,
    color: colors.accent,
    flexShrink: 1,
  },
  fieldLabel: {
    ...type.label,
    fontSize: 10,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: colors.textSecondary,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  keyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    backgroundColor: colors.glass,
  },
  keyInput: {
    flex: 1,
    height: 44,
    paddingVertical: 0,
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.text,
  },
  revealButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    ...type.bodySm,
    fontSize: 11,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingTop: spacing.lg,
    paddingHorizontal: spacing.md,
  },
});
