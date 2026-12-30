import { RouteErrorFallback } from '@/components/route-error-fallback';
import { getLocales } from 'expo-localization';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SoftGlow } from '@/components/backdrops/soft-glow';
import { PressableScale } from '@/components/pressable-scale';
import { Button } from '@/components/ui';
import { control, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import {
  COUNTRIES,
  DEFAULT_COUNTRY,
  LANGUAGES,
  savePreferences,
  type CountryCode,
  type LanguageCode,
} from '@/state/preferences';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';

function deviceCountry(): CountryCode {
  const locales = getLocales();
  const region = locales[0]?.regionCode?.toUpperCase();
  return COUNTRIES.find((item) => item.code === region)?.code ?? DEFAULT_COUNTRY;
}

function deviceLanguage(): LanguageCode | null {
  const tag = getLocales()[0]?.languageTag?.toLowerCase() ?? '';
  if (tag.startsWith('te')) return 'te';
  if (tag.startsWith('hi')) return 'hi';
  if (tag.startsWith('ta')) return 'ta';
  if (tag.startsWith('en')) return 'en';
  return null;
}

export default function SetupScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const bottomInset = useMiniPlayerInset();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<LanguageCode | null>(deviceLanguage);
  const [country, setCountry] = useState<CountryCode>(deviceCountry);
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const heroOpacity = useSharedValue(0);
  const heroY = useSharedValue(20);
  const formOpacity = useSharedValue(0);
  const formY = useSharedValue(20);
  const actionsOpacity = useSharedValue(0);
  const actionsY = useSharedValue(20);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (reduceMotion) {
      heroOpacity.value = withTiming(1, { duration: 0 });
      heroY.value = withTiming(0, { duration: 0 });
      formOpacity.value = withTiming(1, { duration: 0 });
      formY.value = withTiming(0, { duration: 0 });
      actionsOpacity.value = withTiming(1, { duration: 0 });
      actionsY.value = withTiming(0, { duration: 0 });
      return;
    }
    heroOpacity.value = withDelay(150, withTiming(1, { duration: 650 }));
    heroY.value = withDelay(
      150,
      withTiming(0, { duration: 650, easing: Easing.out(Easing.cubic) }),
    );
    formOpacity.value = withDelay(350, withTiming(1, { duration: 650 }));
    formY.value = withDelay(
      350,
      withTiming(0, { duration: 650, easing: Easing.out(Easing.cubic) }),
    );
    actionsOpacity.value = withDelay(550, withTiming(1, { duration: 650 }));
    actionsY.value = withDelay(
      550,
      withTiming(0, { duration: 650, easing: Easing.out(Easing.cubic) }),
    );
  }, [
    actionsOpacity,
    actionsY,
    formOpacity,
    formY,
    heroOpacity,
    heroY,
    reduceMotion,
  ]);

  const heroStyle = useAnimatedStyle(() => ({
    opacity: heroOpacity.value,
    transform: [{ translateY: heroY.value }],
  }));
  const formStyle = useAnimatedStyle(() => ({
    opacity: formOpacity.value,
    transform: [{ translateY: formY.value }],
  }));
  const actionsStyle = useAnimatedStyle(() => ({
    opacity: actionsOpacity.value,
    transform: [{ translateY: actionsY.value }],
  }));

  const canContinue = !saving && name.trim().length > 0 && language !== null;

  const onContinue = async () => {
    if (!language || name.trim().length === 0 || saving) return;
    haptics.medium();
    setSaving(true);
    setSaveError(false);
    try {
      await savePreferences(name.trim(), language, country);
    } catch {
      // Storage refused the write. Staying here lets the user retry instead of
      // landing on Home with a profile that was never saved.
      setSaveError(true);
      setSaving(false);
      return;
    }
    router.replace('/home');
  };

  return (
    <View style={styles.root}>
      <SoftGlow style={styles.glowA} duration={15_000} intensity={0.2} />
      <SoftGlow style={styles.glowB} duration={19_000} intensity={0.16} />

      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <KeyboardStickyView style={styles.flexOffset}>
          <ScrollView
            contentContainerStyle={[styles.scroll, { paddingBottom: spacing.xxl + bottomInset }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Animated.View style={[styles.header, heroStyle]}>
              <PressableScale
                onPress={() => {
                  // Setup is pushed from the welcome screen; falling back keeps
                  // a deep link straight into /setup from dead-ending.
                  if (router.canGoBack()) router.back();
                  else router.replace('/');
                }}
                hitSlop={10}
                style={styles.back}
                accessibilityRole="button"
                accessibilityLabel="Back to welcome">
                <SymbolView
                  name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
                  size={22}
                  tintColor={tc.text}
                />
              </PressableScale>
            </Animated.View>

            <Animated.View style={[styles.hero, heroStyle]}>
              <Text style={styles.title} accessibilityRole="header">
                Tell us about you
              </Text>
              <Text style={styles.subtitle}>Three quick things</Text>
            </Animated.View>

            <Animated.View style={[styles.form, formStyle]}>
              <Text style={styles.label}>What&apos;s your name?</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Your name"
                placeholderTextColor={tc.textSecondary}
                maxLength={20}
                autoCapitalize="words"
                autoCorrect={false}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={[styles.input, focused && styles.inputFocused]}
                accessibilityLabel="Your name"
              />
              <Text style={[styles.label, styles.labelLanguage]}>Your language</Text>
              <View
                style={styles.grid}
                accessibilityRole="radiogroup"
                accessibilityLabel="Your language">
                {LANGUAGES.map((lang) => (
                  <PressableScale
                    key={lang.code}
                    onPress={() => setLanguage(lang.code)}
                    style={[
                      styles.card,
                      language === lang.code && styles.cardSelected,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: language === lang.code }}
                  >
                    <Text style={styles.cardLabel}>{lang.label}</Text>
                    <Text style={styles.cardNative}>{lang.native}</Text>
                  </PressableScale>
                ))}
              </View>
              <Text style={[styles.label, styles.labelRegion]}>Your region</Text>
              <View
                style={styles.grid}
                accessibilityRole="radiogroup"
                accessibilityLabel="Your region">
                {COUNTRIES.map((item) => (
                  <PressableScale
                    key={item.code}
                    onPress={() => setCountry(item.code)}
                    style={[
                      styles.card,
                      country === item.code && styles.cardSelected,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: country === item.code }}
                  >
                    <Text style={styles.cardLabel}>{item.label}</Text>
                    <Text style={styles.cardNative}>{item.native}</Text>
                  </PressableScale>
                ))}
              </View>
            </Animated.View>

          </ScrollView>

          {/* Anchored action bar: the primary CTA never scrolls out of reach,
              so it stays tappable while the language/region grid is browsed.
              It lives inside KeyboardStickyView so it rises with the keyboard
              instead of being hidden under it. */}
          <Animated.View style={[styles.actions, actionsStyle]}>
            <Button
              label={saving ? 'Starting…' : 'Start listening'}
              size="lg"
              fullWidth
              loading={saving}
              disabled={!canContinue}
              onPress={onContinue}
              accessibilityHint="Saves your name, language and region, then opens Home"
              style={styles.cta}
            />
            {saveError ? (
              <Text style={styles.saveError} accessibilityLiveRegion="polite">
                Couldn&apos;t save your profile. Please try again.
              </Text>
            ) : null}
          </Animated.View>
      </KeyboardStickyView>
      </SafeAreaView>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.bg,
    overflow: 'hidden',
  },
  glowA: {
    width: 360,
    height: 360,
    top: -70,
    right: -170,
  },
  glowB: {
    width: 320,
    height: 320,
    bottom: -40,
    left: -170,
  },
  safe: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
  },
  flexOffset: {
    flex: 1,
    paddingBottom: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
  },
  back: {
    width: control.md,
    height: control.md,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hero: {
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    marginTop: spacing.xxl,
  },
  title: {
    ...type.displayLg,
    color: c.text,
    textAlign: 'center',
    textShadowColor: c.accentSoft,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 24,
  },
  subtitle: {
    ...type.body,
    color: c.textSecondary,
    marginTop: spacing.sm,
    textAlign: 'center',
  },
  form: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    marginTop: spacing.xxl,
    marginBottom: spacing.xl,
  },
  label: {
    ...type.bodySemiBold,
    color: c.text,
    marginBottom: spacing.sm,
  },
  labelLanguage: {
    marginTop: spacing.xl,
  },
  labelRegion: {
    marginTop: spacing.xl,
  },
  input: {
    height: 54,
    borderRadius: radius.md,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.bodyLg,
    paddingHorizontal: spacing.lg,
  },
  inputFocused: {
    borderColor: c.accent,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  card: {
    flexBasis: '47%',
    flexGrow: 1,
    borderRadius: radius.md,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    minHeight: 76,
    justifyContent: 'center',
  },
  cardSelected: {
    borderColor: c.accent,
    backgroundColor: c.accentSoft,
  },
  cardLabel: {
    ...type.bodySemiBold,
    color: c.text,
  },
  cardNative: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: spacing.xs,
  },
  actions: {
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    backgroundColor: c.bg,
    borderTopWidth: 1,
    borderTopColor: c.hairlineSoft,
  },
  cta: {
    maxWidth: 420,
    height: 58,
    borderRadius: radius.md,
    shadowColor: c.accent,
    shadowOpacity: 0.3,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  saveError: {
    ...type.bodySm,
    color: c.danger,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="setup" />;
}
