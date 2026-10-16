import { Image } from 'expo-image';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { loadPreferences, type Preferences } from '@/state/preferences';

const BARS = [
  { min: 12, max: 30, duration: 520, delay: 0 },
  { min: 20, max: 42, duration: 640, delay: 120 },
  { min: 10, max: 26, duration: 470, delay: 60 },
  { min: 24, max: 46, duration: 700, delay: 180 },
  { min: 14, max: 34, duration: 560, delay: 90 },
];

function EqBar({ min, max, duration, delay }: (typeof BARS)[number]) {
  const reduceMotion = useReducedMotion();
  const height = useSharedValue(min);

  useEffect(() => {
    if (reduceMotion) {
      height.value = withTiming((min + max) / 2, { duration: 0 });
      return;
    }
    const timer = setTimeout(() => {
      height.value = withRepeat(
        withSequence(
          withTiming(max, { duration, easing: Easing.inOut(Easing.quad) }),
          withTiming(min, { duration, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        true,
      );
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, duration, height, max, min, reduceMotion]);

  const style = useAnimatedStyle(() => ({ height: height.value }));
  return <Animated.View style={[styles.eqBar, style]} />;
}

export default function WelcomeScreen() {
  const bgScale = useSharedValue(1);
  const heroOpacity = useSharedValue(0);
  const heroY = useSharedValue(20);
  const actionsOpacity = useSharedValue(0);
  const actionsY = useSharedValue(20);
  const prefsRef = useRef<Preferences | null>(null);
  const navigateRef = useRef(false);
  // Disabled until the stored profile resolves — tapping early would read a
  // still-null ref and send a returning user to setup. A failed load also
  // resolves (as a new user) so the CTA never sticks disabled.
  const [prefsReady, setPrefsReady] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    let cancelled = false;
    loadPreferences()
      .then((prefs) => {
        if (cancelled) return;
        if (prefs) prefsRef.current = prefs;
      })
      .catch(() => {
        // load failure reads as a new user — CTA still enables below
      })
      .finally(() => {
        if (!cancelled) setPrefsReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      bgScale.value = withTiming(1, { duration: 0 });
      heroOpacity.value = withTiming(1, { duration: 0 });
      heroY.value = withTiming(0, { duration: 0 });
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
    actionsOpacity.value = withDelay(450, withTiming(1, { duration: 650 }));
    actionsY.value = withDelay(
      450,
      withTiming(0, { duration: 650, easing: Easing.out(Easing.cubic) }),
    );
  }, [actionsOpacity, actionsY, bgScale, heroOpacity, heroY, reduceMotion]);

  const bgStyle = useAnimatedStyle(() => ({ transform: [{ scale: bgScale.value }] }));
  const heroStyle = useAnimatedStyle(() => ({
    opacity: heroOpacity.value,
    transform: [{ translateY: heroY.value }],
  }));
  const actionsStyle = useAnimatedStyle(() => ({
    opacity: actionsOpacity.value,
    transform: [{ translateY: actionsY.value }],
  }));

  const onGetStarted = () => {
    if (!prefsReady || navigateRef.current) return;
    navigateRef.current = true;
    if (prefsRef.current) {
      router.replace('/home');
    } else {
      router.push('/setup');
    }
    setTimeout(() => {
      navigateRef.current = false;
    }, 600);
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
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <Animated.View style={[styles.hero, heroStyle]}>
          <View style={styles.eqMark} accessibilityLabel="Equalizer">
            {BARS.map((bar, index) => (
              <EqBar key={index} {...bar} />
            ))}
          </View>
          <Text style={styles.title}>Eeshara</Text>
          <Text style={styles.tagline}>Your songs. Your vibe.</Text>
        </Animated.View>

        <Animated.View style={[styles.actions, actionsStyle]}>
          <PressableScale
            onPress={onGetStarted}
            disabled={!prefsReady}
            style={[styles.cta, !prefsReady && styles.ctaDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Get started">
            <Text style={styles.ctaLabel}>Get Started</Text>
          </PressableScale>
          <Text style={styles.caption}>No account needed</Text>
        </Animated.View>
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
  safe: {
    flex: 1,
    justifyContent: 'space-between',
  },
  hero: {
    alignItems: 'center',
    // SafeAreaView already clears the notch — this is content spacing only.
    paddingTop: spacing.xxl,
    paddingHorizontal: spacing.xl,
  },
  eqMark: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 5,
    height: 46,
    marginBottom: 22,
  },
  eqBar: {
    width: 5,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  title: {
    ...type.hero,
    color: colors.text,
    textAlign: 'center',
    textShadowColor: colors.accentSoft,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 24,
  },
  tagline: {
    ...type.body,
    fontSize: 16,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    letterSpacing: 0.3,
    textAlign: 'center',
  },
  actions: {
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingBottom: 20,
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
  ctaLabel: {
    fontSize: 16,
    fontFamily: fonts.bodyBold,
    color: colors.accentInk,
    letterSpacing: 0.2,
  },
  ctaDisabled: {
    opacity: 0.5,
  },
  caption: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
});
