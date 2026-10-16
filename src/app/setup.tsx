import { Image } from 'expo-image';
import { getLocales } from 'expo-localization';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import {
  COUNTRIES,
  DEFAULT_COUNTRY,
  LANGUAGES,
  savePreferences,
  type CountryCode,
  type LanguageCode,
} from '@/state/preferences';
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
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<LanguageCode | null>(deviceLanguage);
  const [country, setCountry] = useState<CountryCode>(deviceCountry);
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);

  const bgScale = useSharedValue(1);
  const heroOpacity = useSharedValue(0);
  const heroY = useSharedValue(20);
  const formOpacity = useSharedValue(0);
  const formY = useSharedValue(20);
  const actionsOpacity = useSharedValue(0);
  const actionsY = useSharedValue(20);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (reduceMotion) {
      bgScale.value = withTiming(1, { duration: 0 });
      heroOpacity.value = withTiming(1, { duration: 0 });
      heroY.value = withTiming(0, { duration: 0 });
      formOpacity.value = withTiming(1, { duration: 0 });
      formY.value = withTiming(0, { duration: 0 });
      actionsOpacity.value = withTiming(1, { duration: 0 });
      actionsY.value = withTiming(0, { duration: 0 });
      return;
    }
    bgScale.value = withRepeat(
      withTiming(1.05, { duration: 7000, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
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
    bgScale,
    formOpacity,
    formY,
    heroOpacity,
    heroY,
    reduceMotion,
  ]);

  const bgStyle = useAnimatedStyle(() => ({
    transform: [{ scale: bgScale.value }],
  }));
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
    try {
      await savePreferences(name.trim(), language, country);
    } catch {
      // storage unavailable — continue anyway
    }
    router.replace('/home');
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Animated.View style={[StyleSheet.absoluteFill, bgStyle]}>
        <Image
          source={require('../../assets/images/welcome-bg.jpeg')}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessibilityIgnoresInvertColors
        />
      </Animated.View>
      <View style={styles.tint} pointerEvents="none" />

      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Animated.View style={[styles.header, heroStyle]}>
              <PressableScale
                onPress={() => router.back()}
                hitSlop={10}
                style={styles.back}
                accessibilityRole="button"
                accessibilityLabel="Back to welcome">
                <SymbolView
                  name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
                  size={22}
                  tintColor={colors.text}
                />
              </PressableScale>
              <View style={styles.dots}>
                <View style={styles.dotInactive} />
                <View style={styles.dotActive} />
              </View>
            </Animated.View>

            <Animated.View style={[styles.hero, heroStyle]}>
              <Text style={styles.title}>Tell us about you</Text>
              <Text style={styles.subtitle}>Three quick things</Text>
            </Animated.View>

            <Animated.View style={[styles.form, formStyle]}>
              <Text style={styles.label}>What&apos;s your name?</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Your name"
                placeholderTextColor={colors.textSecondary}
                maxLength={20}
                autoCapitalize="words"
                autoCorrect={false}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={[styles.input, focused && styles.inputFocused]}
                accessibilityLabel="Your name"
              />
              <Text style={[styles.label, styles.labelLanguage]}>Your language</Text>
              <View style={styles.grid}>
                {LANGUAGES.map((lang) => (
                  <PressableScale
                    key={lang.code}
                    onPress={() => setLanguage(lang.code)}
                    style={[
                      styles.card,
                      language === lang.code && styles.cardSelected,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: language === lang.code }}
                  >
                    <Text style={styles.cardLabel}>{lang.label}</Text>
                    <Text style={styles.cardNative}>{lang.native}</Text>
                  </PressableScale>
                ))}
              </View>
              <Text style={[styles.label, styles.labelRegion]}>Your region</Text>
              <View style={styles.grid}>
                {COUNTRIES.map((item) => (
                  <PressableScale
                    key={item.code}
                    onPress={() => setCountry(item.code)}
                    style={[
                      styles.card,
                      country === item.code && styles.cardSelected,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: country === item.code }}
                  >
                    <Text style={styles.cardLabel}>{item.label}</Text>
                    <Text style={styles.cardNative}>{item.native}</Text>
                  </PressableScale>
                ))}
              </View>
            </Animated.View>

            <Animated.View style={[styles.actions, actionsStyle]}>
              <PressableScale
                onPress={onContinue}
                disabled={!canContinue}
                haptic={false}
                style={[styles.cta, !canContinue && styles.ctaDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Start listening"
                accessibilityState={{ disabled: !canContinue }}
              >
                <Text style={styles.ctaLabel}>Start Listening</Text>
              </PressableScale>
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  tint: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.scrimSoft,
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dotInactive: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.hairlineSoft,
  },
  dotActive: {
    width: 18,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  hero: {
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    marginTop: 36,
  },
  title: {
    fontFamily: fonts.display,
    fontSize: 34,
    color: colors.text,
    letterSpacing: -1,
    textAlign: 'center',
    textShadowColor: colors.accentSoft,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 24,
  },
  subtitle: {
    ...type.body,
    fontSize: 15,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    letterSpacing: 0.3,
    textAlign: 'center',
  },
  form: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    marginTop: 40,
  },
  label: {
    ...type.body,
    fontSize: 14,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
    opacity: 0.75,
    marginBottom: spacing.sm,
    letterSpacing: 0.3,
  },
  labelLanguage: {
    marginTop: 26,
  },
  labelRegion: {
    marginTop: 26,
  },
  input: {
    height: 54,
    borderRadius: radius.md,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    color: colors.text,
    fontSize: 16,
    fontFamily: fonts.body,
    paddingHorizontal: spacing.lg,
  },
  inputFocused: {
    borderColor: colors.accent,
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
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    minHeight: 76,
    justifyContent: 'center',
  },
  cardSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  cardLabel: {
    ...type.body,
    fontSize: 16,
    fontFamily: fonts.bodyBold,
    color: colors.text,
  },
  cardNative: {
    ...type.body,
    fontSize: 15,
    color: colors.textSecondary,
    marginTop: 4,
  },
  actions: {
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xxl,
    paddingBottom: spacing.lg,
  },
  cta: {
    width: '100%',
    maxWidth: 420,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaDisabled: {
    opacity: 0.4,
  },
  ctaLabel: {
    fontSize: 16,
    fontFamily: fonts.bodyBold,
    color: colors.accentInk,
    letterSpacing: 0.2,
  },
});
