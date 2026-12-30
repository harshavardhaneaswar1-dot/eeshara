import { RouteErrorFallback } from '@/components/route-error-fallback';
import { BlurTargetView, BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { verifyKey } from '@/api/key-verify';
import { PressableScale } from '@/components/pressable-scale';
import { ProviderCard } from '@/components/provider-card';
import { useToast } from '@/components/toast';
import { radius, shadow, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import {
  BACKUP_KEY_PROVIDERS,
  getAllApiKeys,
  getBackupKeys,
  PROVIDERS,
  saveApiKey,
  saveBackupKey,
  supportsBackupKeys,
  type BackupProviderId,
  type Provider,
  type ProviderId,
} from '@/state/api-keys';
import { haptics } from '@/utils/haptics';

type ProviderValues = Record<ProviderId, string>;
type ProviderFlags = Record<ProviderId, boolean>;
type ProviderErrors = Record<ProviderId, string | null>;
type BackupValues = Record<BackupProviderId, string[]>;
type BackupFlags = Record<BackupProviderId, boolean[]>;
type BackupErrors = Record<BackupProviderId, (string | null)[]>;

type PopupState = {
  type: 'testing' | 'success' | 'error';
  title: string;
  message?: string;
} | null;

const EMPTY_VALUES: ProviderValues = { gemini: '', nvidia: '', freeai: '', tavily: '' };
const EMPTY_FLAGS: ProviderFlags = { gemini: false, nvidia: false, freeai: false, tavily: false };
const EMPTY_TESTING: ProviderFlags = { gemini: false, nvidia: false, freeai: false, tavily: false };
const EMPTY_ERRORS: ProviderErrors = { gemini: null, nvidia: null, freeai: null, tavily: null };
const EMPTY_BACKUP_VALUES: BackupValues = {
  gemini: ['', '', '', ''],
  nvidia: ['', '', '', ''],
  freeai: ['', '', '', ''],
  tavily: ['', '', '', ''],
};
const EMPTY_BACKUP_REVEALED: BackupFlags = {
  gemini: [false, false, false, false],
  nvidia: [false, false, false, false],
  freeai: [false, false, false, false],
  tavily: [false, false, false, false],
};
const EMPTY_BACKUP_ERRORS: BackupErrors = {
  gemini: [null, null, null, null],
  nvidia: [null, null, null, null],
  freeai: [null, null, null, null],
  tavily: [null, null, null, null],
};

const PROVIDER_ICONS: Record<
  ProviderId,
  { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol }
> = {
  gemini: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  nvidia: { ios: 'cpu', android: 'memory', web: 'memory' },
  freeai: { ios: 'bolt.fill', android: 'bolt', web: 'bolt' },
  tavily: { ios: 'globe', android: 'public', web: 'public' },
};

/** One short paragraph per card: what it is for and how to get the key. */
const PROVIDER_SUMMARIES: Record<ProviderId, string> = {
  gemini:
    'Fast free replies with music + web tools. Create a key in Google AI Studio → API Keys; it starts with AIza.',
  nvidia:
    'Text-only free tier with Nemotron 3.5 Lightning. Create a key on NVIDIA Build → API Keys; it starts with nvapi-.',
  freeai:
    'Free OpenAI-compatible chat, coding and reasoning routes with tool calling. Create an API token at freeai.com → Settings → API; no per-minute or daily request limit.',
  tavily:
    'Real-time web search and answer generation built for AI agents. Free 1,000 requests/month at app.tavily.com; key starts with tvly-.',
};

/** Sign-up wording differs between providers. */
const PROVIDER_STEPS: Record<ProviderId, { signup: string; create: string }> = {
  gemini: {
    signup: 'Sign up with your Google account',
    create: 'Create API key and copy the API key (keep no expiration)',
  },
  nvidia: {
    signup: 'Sign in with your NVIDIA account',
    create: 'Create an API key and copy it (it starts with nvapi-)',
  },
  freeai: {
    signup: 'Sign in at freeai.com with a free account',
    create: 'Create an API token in Settings → API and copy it',
  },
  tavily: {
    signup: 'Sign up for a free account at app.tavily.com',
    create: 'Copy your API key from the dashboard (starts with tvly-)',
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
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const blurTargetRef = useRef<ViewInstance | null>(null);
  const bottomInset = useMiniPlayerInset();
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
  const carouselRef = useRef<ScrollViewInstance | null>(null);
  const pageScrollRef = useRef<ScrollViewInstance | null>(null);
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
    freeai: false,
    tavily: false,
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
          freeai: false,
          tavily: false,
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

  const toast = useToast();
  const [testing, setTesting] = useState<ProviderFlags>(EMPTY_TESTING);
  const [errors, setErrors] = useState<ProviderErrors>(EMPTY_ERRORS);
  const [extraTesting, setExtraTesting] = useState<Record<string, boolean>>({});
  const [extraErrors, setExtraErrors] = useState<BackupErrors>(EMPTY_BACKUP_ERRORS);
  const [popup, setPopup] = useState<PopupState>(null);

  useEffect(() => {
    if (!popup || popup.type === 'testing') return;
    const timer = setTimeout(
      () => setPopup(null),
      popup.type === 'error' ? 5000 : 3500,
    );
    return () => clearTimeout(timer);
  }, [popup]);

  const testAndSaveKey = async (id: ProviderId, value: string, isManual = false) => {
    const trimmed = value.trim();
    const provider = PROVIDERS.find((p) => p.id === id);
    const providerName = provider?.name ?? id;

    if (!trimmed) {
      await saveApiKey(id, '').catch(() => undefined);
      setSaved((previous) => ({ ...previous, [id]: false }));
      setErrors((previous) => ({ ...previous, [id]: null }));
      if (isManual) {
        toast(`${providerName} key removed`, 'warning');
      }
      return;
    }

    setTesting((previous) => ({ ...previous, [id]: true }));
    setPopup({
      type: 'testing',
      title: `Testing ${providerName} key...`,
      message: 'Connecting to provider to verify access',
    });

    const result = await verifyKey(id, trimmed);
    setTesting((previous) => ({ ...previous, [id]: false }));

    if (result.ok) {
      try {
        await saveApiKey(id, trimmed);
        setSaved((previous) => ({ ...previous, [id]: true }));
        setErrors((previous) => ({ ...previous, [id]: null }));
        haptics.success();
        setPopup({
          type: 'success',
          title: 'API key is saved',
          message: `${providerName} key verified and encrypted on device.`,
        });
        toast(`${providerName} API key is saved`, 'success');
      } catch {
        haptics.error();
        setSaved((previous) => ({ ...previous, [id]: false }));
        setPopup({
          type: 'error',
          title: 'API key error',
          message: 'Failed to write key to secure storage.',
        });
        toast('Failed to save API key to secure store', 'error');
      }
    } else {
      haptics.error();
      setSaved((previous) => ({ ...previous, [id]: false }));
      setErrors((previous) => ({ ...previous, [id]: result.reason }));
      setPopup({
        type: 'error',
        title: 'API key error',
        message: `${providerName}: ${result.reason}`,
      });
      toast(`API key error: ${result.reason}`, 'error');
    }
  };

  const extraTimerKey = (provider: BackupProviderId, index: number) =>
    `${provider}:${index}`;

  const testAndSaveBackupKey = async (
    provider: BackupProviderId,
    index: number,
    value: string,
    isManual = false,
  ) => {
    const trimmed = value.trim();
    const slot = index + 2;

    if (!trimmed) {
      await saveBackupKey(provider, slot, '').catch(() => undefined);
      setExtraErrors((previous) => {
        const next = [...previous[provider]];
        next[index] = null;
        return { ...previous, [provider]: next };
      });
      if (isManual) {
        toast(`Backup key ${slot} removed`, 'warning');
      }
      return;
    }

    const timerKey = extraTimerKey(provider, index);
    setExtraTesting((previous) => ({ ...previous, [timerKey]: true }));
    setPopup({
      type: 'testing',
      title: `Testing Backup key ${slot}...`,
      message: 'Connecting to provider to verify access',
    });

    const result = await verifyKey(provider, trimmed);
    setExtraTesting((previous) => ({ ...previous, [timerKey]: false }));

    if (result.ok) {
      try {
        await saveBackupKey(provider, slot, trimmed);
        setExtraErrors((previous) => {
          const next = [...previous[provider]];
          next[index] = null;
          return { ...previous, [provider]: next };
        });
        haptics.success();
        setPopup({
          type: 'success',
          title: 'API key is saved',
          message: `Backup key ${slot} verified and saved.`,
        });
        toast(`API key ${slot} is saved`, 'success');
      } catch {
        haptics.error();
        setPopup({
          type: 'error',
          title: 'API key error',
          message: 'Failed to write backup key to storage.',
        });
        toast(`Failed to save backup key ${slot}`, 'error');
      }
    } else {
      haptics.error();
      setExtraErrors((previous) => {
        const next = [...previous[provider]];
        next[index] = result.reason;
        return { ...previous, [provider]: next };
      });
      setPopup({
        type: 'error',
        title: 'API key error',
        message: `Backup key ${slot}: ${result.reason}`,
      });
      toast(`API key ${slot} error: ${result.reason}`, 'error');
    }
  };

  const flushSave = (id: ProviderId) => {
    const pending = saveTimers.current.get(id);
    if (pending) {
      clearTimeout(pending);
      saveTimers.current.delete(id);
    }
    void testAndSaveKey(id, keysRef.current[id], true);
  };

  const handleKeyChange = (id: ProviderId, value: string) => {
    setKeys((previous) => ({ ...previous, [id]: value }));
    setSaved((previous) => ({ ...previous, [id]: false }));
    setErrors((previous) => ({ ...previous, [id]: null }));
    const pending = saveTimers.current.get(id);
    if (pending) clearTimeout(pending);
    saveTimers.current.set(
      id,
      setTimeout(() => {
        saveTimers.current.delete(id);
        void testAndSaveKey(id, value);
      }, SAVE_DELAY_MS),
    );
  };

  const toggleReveal = (id: ProviderId) => {
    setRevealed((previous) => ({ ...previous, [id]: !previous[id] }));
  };

  const flushExtraSave = (provider: BackupProviderId, index: number) => {
    const timerKey = extraTimerKey(provider, index);
    const pending = extraSaveTimers.current.get(timerKey);
    if (pending) {
      clearTimeout(pending);
      extraSaveTimers.current.delete(timerKey);
    }
    void testAndSaveBackupKey(
      provider,
      index,
      extraKeysRef.current[provider][index] ?? '',
      true,
    );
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
    extraKeysRef.current = next;
    setExtraKeys(next);
    setExtraErrors((previous) => {
      const updated = [...previous[provider]];
      updated[index] = null;
      return { ...previous, [provider]: updated };
    });
    const timerKey = extraTimerKey(provider, index);
    const pending = extraSaveTimers.current.get(timerKey);
    if (pending) clearTimeout(pending);
    extraSaveTimers.current.set(
      timerKey,
      setTimeout(() => {
        extraSaveTimers.current.delete(timerKey);
        void testAndSaveBackupKey(provider, index, value);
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
   *  the bottom of the box on every provider. Recomputed on every layout —
   *  a ratchet that only ever grew would strand the page below the fold once
   *  a card expanded. */
  const handleCardLayout = (id: ProviderId, height: number) => {
    cardHeightsRef.current[id] = height;
    const tallest = PROVIDERS.reduce(
      (max, provider) => Math.max(max, cardHeightsRef.current[provider.id] ?? 0),
      0,
    );
    setTallestCard((current) => (Math.abs(current - tallest) < 1 ? current : tallest));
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
        void testAndSaveKey(provider.id, keysRef.current[provider.id]);
      }
    }
    for (const provider of BACKUP_KEY_PROVIDERS) {
      if (!extraKeysLoadedRef.current[provider]) continue;
      extraKeysRef.current[provider].forEach((key, index) => {
        const timerKey = extraTimerKey(provider, index);
        const pending = extraSaveTimers.current.get(timerKey);
        if (pending) {
          clearTimeout(pending);
          extraSaveTimers.current.delete(timerKey);
          void testAndSaveBackupKey(provider, index, key);
        }
      });
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/home');
    }
  };



  /** A provider is ready when any of its saved keys is filled. */
  const providerReady = (provider: Provider): boolean =>
    (saved[provider.id] && keys[provider.id].trim().length > 0) ||
    (supportsBackupKeys(provider.id) &&
      extraKeys[provider.id].some((key) => key.trim().length > 0));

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
            Add up to four extra keys here. When the main key reaches its limit, the app uses
            these automatically so chat can keep going.
          </Text>
        </View>
        <View style={styles.extraKeys}>
          {backupKeys.map((extraKey, index) => {
            const timerKey = extraTimerKey(provider, index);
            const isTestingSlot = Boolean(extraTesting[timerKey]);
            const errorReason = extraErrors[provider]?.[index];
            const isFilled = extraKey.trim().length > 0;

            return (
              <View key={index}>
                <View style={styles.extraKeyHeaderRow}>
                  <Text style={styles.extraKeyTitle}>API key {index + 2}</Text>
                  {isTestingSlot ? (
                    <View style={styles.extraBadgeTesting}>
                      <ActivityIndicator
                        size="small"
                        color={tc.accent}
                        style={styles.extraBadgeSpinner}
                      />
                      <Text style={styles.extraBadgeTestingText}>Testing...</Text>
                    </View>
                  ) : errorReason ? (
                    <Text style={styles.extraBadgeErrorText}>Error</Text>
                  ) : isFilled ? (
                    <Text style={styles.extraBadgeSavedText}>Saved</Text>
                  ) : null}
                </View>
                <View
                  style={[
                    styles.keyRow,
                    styles.extraKeyRow,
                    Boolean(errorReason) && styles.keyRowError,
                  ]}>
                  <TextInput
                    style={[styles.keyInput, styles.extraKeyInput]}
                    value={extraKey}
                    onChangeText={(next) => handleExtraKeyChange(provider, index, next)}
                    onBlur={() => flushExtraSave(provider, index)}
                    onSubmitEditing={() => flushExtraSave(provider, index)}
                    placeholder="Paste here"
                    placeholderTextColor={tc.textSecondary}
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
                      tintColor={tc.textSecondary}
                    />
                  </PressableScale>
                </View>
                {errorReason ? (
                  <View style={styles.inlineErrorRow}>
                    <SymbolView
                      name={{
                        ios: 'exclamationmark.circle.fill',
                        android: 'error',
                        web: 'error',
                      }}
                      size={12}
                      tintColor={tc.danger}
                    />
                    <Text style={styles.inlineErrorText} numberOfLines={1}>
                      {errorReason}
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          })}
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
    const errorReason = errors[provider.id];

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
                  <SymbolView name={LINK_ICON} size={11} tintColor={tc.accent} />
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
          <View style={[styles.keyRow, Boolean(errorReason) && styles.keyRowError]}>
            <TextInput
              style={[styles.keyInput, styles.compactKeyInput]}
              value={value}
              onChangeText={(next) => handleKeyChange(provider.id, next)}
              onBlur={() => flushSave(provider.id)}
              onSubmitEditing={() => flushSave(provider.id)}
              placeholder="Paste here"
              placeholderTextColor={tc.textSecondary}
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
                tintColor={tc.textSecondary}
              />
            </PressableScale>
          </View>
          {errorReason ? (
            <View style={styles.inlineErrorRow}>
              <SymbolView
                name={{
                  ios: 'exclamationmark.circle.fill',
                  android: 'error',
                  web: 'error',
                }}
                size={12}
                tintColor={tc.danger}
              />
              <Text style={styles.inlineErrorText} numberOfLines={2}>
                {errorReason}
              </Text>
            </View>
          ) : null}
        </View>

        {backupProvider && renderBackupSection(backupProvider)}
      </>
    );
  };

  return (
    <View style={styles.root}>
      <BlurTargetView
        ref={blurTargetRef}
        style={StyleSheet.absoluteFill}
        pointerEvents="none">
        <View style={[StyleSheet.absoluteFill, styles.backdrop]}>
          <LinearGradient
            colors={[tc.ambientVioletSoft, tc.fade.violet]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={[styles.glowBand, styles.violetBand]}
          />
          <LinearGradient
            colors={[tc.fade.accent, tc.accentFaint]}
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
              tintColor={tc.text}
            />
          </PressableScale>
          <View style={styles.headerText}>
            <Text style={styles.title} accessibilityRole="header">
              API keys
            </Text>
            <Text style={styles.subtitle}>AI & search providers. Keys never leave this device.</Text>
          </View>
        </View>

        {popup ? (
          <Animated.View
            entering={FadeInUp.duration(240)}
            exiting={FadeOutUp.duration(180)}
            style={styles.popupAnchor}>
            <PressableScale
              onPress={() => setPopup(null)}
              haptic={false}
              style={[
                styles.popupCard,
                popup.type === 'success' && styles.popupCardSuccess,
                popup.type === 'error' && styles.popupCardError,
                popup.type === 'testing' && styles.popupCardTesting,
              ]}
              accessibilityRole="alert"
              accessibilityLabel={`${popup.title}: ${popup.message || ''}`}>
              <View style={styles.popupLeft}>
                {popup.type === 'testing' ? (
                  <ActivityIndicator size="small" color={tc.accent} />
                ) : (
                  <SymbolView
                    name={
                      popup.type === 'success'
                        ? {
                            ios: 'checkmark.circle.fill',
                            android: 'check_circle',
                            web: 'check_circle',
                          }
                        : {
                            ios: 'exclamationmark.circle.fill',
                            android: 'error',
                            web: 'error',
                          }
                    }
                    size={20}
                    tintColor={popup.type === 'success' ? tc.success : tc.danger}
                  />
                )}
              </View>
              <View style={styles.popupBody}>
                <Text
                  style={[
                    styles.popupTitle,
                    popup.type === 'success' && styles.popupTitleSuccess,
                    popup.type === 'error' && styles.popupTitleError,
                  ]}>
                  {popup.title}
                </Text>
                {popup.message ? (
                  <Text style={styles.popupMessage} numberOfLines={2}>
                    {popup.message}
                  </Text>
                ) : null}
              </View>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={13}
                tintColor={tc.textSecondary}
              />
            </PressableScale>
          </Animated.View>
        ) : null}

        <ScrollView
          ref={pageScrollRef}
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: spacing.sm + Math.max(keyboardHeight, bottomInset) },
          ]}
          scrollEnabled
          bounces={false}
          overScrollMode="never"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}>
          <View style={styles.readinessRow}>
            <Text style={styles.sectionLabel}>Providers</Text>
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
                        colors={[tc.glass, tc.fade.white]}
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
                              tintColor={tc.accent}
                            />
                          </View>
                          <Text style={styles.providerName}>{provider.name}</Text>
                          <View style={styles.headerRightControls}>
                            <View
                              style={[
                                styles.statusPill,
                                testing[provider.id] && styles.statusPillTesting,
                                Boolean(errors[provider.id]) && styles.statusPillError,
                                ready && !errors[provider.id] && styles.statusPillOn,
                              ]}>
                              {testing[provider.id] ? (
                                <ActivityIndicator
                                  size="small"
                                  color={tc.accent}
                                  style={styles.pillSpinner}
                                />
                              ) : (
                                <Text
                                  style={[
                                    styles.providerStatus,
                                    Boolean(errors[provider.id]) && styles.providerStatusError,
                                    ready && !errors[provider.id] && styles.providerStatusOn,
                                  ]}>
                                  {errors[provider.id]
                                    ? 'Error'
                                    : ready
                                      ? 'Saved'
                                      : value.trim()
                                        ? 'Unsaved'
                                        : 'Not set'}
                                </Text>
                              )}
                            </View>
                            <PressableScale
                              onPress={() => {
                                flushSave(provider.id);
                                if (backupProvider && extraKeysLoadedRef.current[backupProvider]) {
                                  extraKeysRef.current[backupProvider].forEach((k, idx) => {
                                    if (k.trim().length > 0) {
                                      flushExtraSave(backupProvider, idx);
                                    }
                                  });
                                }
                              }}
                              hitSlop={6}
                              style={styles.headerSave}
                              accessibilityRole="button"
                              accessibilityLabel={`Save ${provider.name} API key`}>
                              <Text style={styles.headerSaveLabel}>Save</Text>
                            </PressableScale>
                          </View>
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
                              <SymbolView name={LINK_ICON} size={11} tintColor={tc.accent} />
                            </PressableScale>

                            <Text style={styles.fieldLabel}>API key</Text>
                            <View
                              style={[
                                styles.keyRow,
                                Boolean(errors[provider.id]) && styles.keyRowError,
                              ]}>
                              <TextInput
                                style={styles.keyInput}
                                value={value}
                                onChangeText={(next) => handleKeyChange(provider.id, next)}
                                onBlur={() => flushSave(provider.id)}
                                onSubmitEditing={() => flushSave(provider.id)}
                                placeholder={provider.placeholder}
                                placeholderTextColor={tc.textSecondary}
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
                                  tintColor={tc.textSecondary}
                                />
                              </PressableScale>
                            </View>
                            {errors[provider.id] ? (
                              <View style={styles.inlineErrorRow}>
                                <SymbolView
                                  name={{
                                    ios: 'exclamationmark.circle.fill',
                                    android: 'error',
                                    web: 'error',
                                  }}
                                  size={12}
                                  tintColor={tc.danger}
                                />
                                <Text style={styles.inlineErrorText} numberOfLines={2}>
                                  {errors[provider.id]}
                                </Text>
                              </View>
                            ) : null}
                          </>
                        )}
                      </View>
                    </View>
                  </View>
                </ProviderCard>
              );
            })}
          </ScrollView>

          <View style={styles.pager} accessibilityRole="tablist" accessibilityLabel="AI providers">
            {PROVIDERS.map((provider, index) => {
              const active = index === activeProvider;
              return (
                <PressableScale
                  key={provider.id}
                  onPress={() => scrollToProvider(index)}
                  haptic={false}
                  style={[styles.pagerButton, active && styles.pagerButtonActive]}
                  accessibilityRole="tab"
                  accessibilityLabel={`${provider.name} settings`}
                  accessibilityState={{ selected: active }}>
                  <Text style={[styles.pagerLabel, active && styles.pagerLabelActive]}>
                    {provider.name}
                  </Text>
                </PressableScale>
              );
            })}
          </View>

          <Text style={styles.caption}>
            Chat starts with Gemini Auto and falls back to FreeAI when a token is saved;
            NVIDIA and FreeAI routes can also be pinned.
          </Text>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.bg,
  },
  glowBand: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  backdrop: {
    backgroundColor: c.bg,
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
    color: c.text,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: 2,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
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
    color: c.textSecondary,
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
    backgroundColor: c.hairlineSoft,
  },
  readinessDotOn: {
    backgroundColor: c.accent,
  },
  readinessText: {
    ...type.label,
    color: c.textSecondary,
  },
  cardsScroll: {
    flex: 1,
    marginHorizontal: -spacing.lg,
  },
  pager: {
    flexDirection: 'row',
    alignSelf: 'center',
    alignItems: 'center',
    marginTop: spacing.lg,
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  pagerButton: {
    minWidth: 76,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagerButtonActive: {
    backgroundColor: c.accentSoft,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  pagerLabel: {
    ...type.bodySemiBold,
    color: c.textSecondary,
  },
  pagerLabelActive: {
    color: c.accent,
  },
  cardGlow: {
    borderRadius: radius.xl,
    // Accent-tinted halo — geometry stays the constant cardGlow recipe, the
    // shadow colour follows the palette.
    ...shadow.cardGlow,
    shadowColor: c.accent,
  },
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: c.accentLine,
    backgroundColor: c.surface1,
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
    backgroundColor: c.accentSoft,
  },
  providerName: {
    ...type.heading,
    color: c.text,
    flex: 1,
  },
  stepsHeading: {
    ...type.bodySemiBold,
    color: c.text,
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
    backgroundColor: c.accentLine,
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
    borderColor: c.accentLine,
    backgroundColor: c.surface1,
  },
  stepBadgeText: {
    ...type.label,
    color: c.accent,
  },
  stepContent: {
    flex: 1,
    minWidth: 0,
  },
  stepTitle: {
    ...type.body,
    color: c.text,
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
    color: c.accent,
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
    backgroundColor: c.hairlineSoft,
  },
  backupHeader: {
    marginTop: 4,
    alignItems: 'center',
  },
  backupHeading: {
    ...type.bodySemiBold,
    color: c.text,
    textAlign: 'center',
  },
  backupDescription: {
    ...type.caption,
    color: c.textSecondary,
    textAlign: 'center',
    marginTop: 2,
  },
  extraKeys: {
    marginTop: 4,
    gap: 4,
  },
  extraKeyTitle: {
    ...type.overline,
    textTransform: 'uppercase',
    color: c.textSecondary,
    marginBottom: 0,
  },
  extraKeyRow: {
    paddingRight: spacing.xs,
  },
  extraKeyInput: {
    height: 34,
    ...type.caption,
  },
  headerSave: {
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  headerSaveLabel: {
    ...type.micro,
    color: c.onAccent,
  },
  statusPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.glass,
  },
  statusPillOn: {
    borderColor: c.accentLine,
    backgroundColor: c.accentSoft,
  },
  providerStatus: {
    ...type.label,
    color: c.textSecondary,
  },
  providerStatusOn: {
    color: c.accent,
  },
  providerSummary: {
    ...type.bodySm,
    color: c.textSecondary,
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
    color: c.accent,
    flexShrink: 1,
  },
  fieldLabel: {
    ...type.overline,
    textTransform: 'uppercase',
    color: c.textSecondary,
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
    borderColor: c.hairlineSoft,
    backgroundColor: c.glass,
  },
  keyInput: {
    flex: 1,
    height: 44,
    paddingVertical: 0,
    ...type.body,
    color: c.text,
  },
  revealButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  popupAnchor: {
    position: 'absolute',
    top: 76,
    left: spacing.lg,
    right: spacing.lg,
    zIndex: 999,
  },
  popupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    ...shadow.bubble,
  },
  popupCardSuccess: {
    borderColor: c.successBorder,
    backgroundColor: c.surface2,
  },
  popupCardError: {
    borderColor: c.dangerBorder,
    backgroundColor: c.surface2,
  },
  popupCardTesting: {
    borderColor: c.accentLine,
    backgroundColor: c.surface2,
  },
  popupLeft: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  popupBody: {
    flex: 1,
    minWidth: 0,
  },
  popupTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  popupTitleSuccess: {
    color: c.success,
  },
  popupTitleError: {
    color: c.danger,
  },
  popupMessage: {
    ...type.caption,
    color: c.textSecondary,
    marginTop: 1,
  },
  headerRightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  pillSpinner: {
    transform: [{ scale: 0.7 }],
  },
  statusPillTesting: {
    borderColor: c.accentLine,
    backgroundColor: c.accentSoft,
  },
  statusPillError: {
    borderColor: c.dangerBorder,
    backgroundColor: c.dangerSoft,
  },
  providerStatusError: {
    color: c.danger,
  },
  keyRowError: {
    borderColor: c.dangerBorder,
  },
  inlineErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    marginLeft: 4,
  },
  inlineErrorText: {
    ...type.caption,
    color: c.danger,
    flex: 1,
  },
  extraKeyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  extraBadgeTesting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  extraBadgeSpinner: {
    transform: [{ scale: 0.6 }],
  },
  extraBadgeTestingText: {
    ...type.micro,
    color: c.accent,
  },
  extraBadgeSavedText: {
    ...type.micro,
    color: c.success,
  },
  extraBadgeErrorText: {
    ...type.micro,
    color: c.danger,
  },
  caption: {
    ...type.caption,
    color: c.textSecondary,
    textAlign: 'center',
    paddingTop: spacing.lg,
    paddingHorizontal: spacing.md,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="api keys" />;
}
