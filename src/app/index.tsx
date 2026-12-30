import { RouteErrorFallback } from '@/components/route-error-fallback';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Ellipse, Path, Rect } from 'react-native-svg';

import { SoftGlow } from '@/components/backdrops/soft-glow';
import { PressableScale } from '@/components/pressable-scale';
import { fonts, spacing } from '@/constants/tokens';
import { loadPreferences, type Preferences } from '@/state/preferences';
import { type ThemeColors, usePalette, useThemedStyles, withAlpha } from '@/theme';

/** Bar heights from the welcome composition, tallest at the fifth bar. */
const BAR_HEIGHTS = [35, 65, 95, 55, 115, 70, 100, 45, 80, 35];
const ACTIVE_BAR = 4;

export default function WelcomeScreen() {
  const logoOpacity = useSharedValue(0);
  const logoY = useSharedValue(14);
  const contentOpacity = useSharedValue(0);
  const contentY = useSharedValue(18);
  const bottomOpacity = useSharedValue(0);
  const bottomY = useSharedValue(18);
  const prefsRef = useRef<Preferences | null>(null);
  const navigateRef = useRef(false);
  // Disabled until the stored profile resolves — tapping early would read a
  // still-null ref and send a returning user to setup. A failed load also
  // resolves (as a new user) so the CTA never sticks disabled.
  const [prefsReady, setPrefsReady] = useState(false);
  const reduceMotion = useReducedMotion();
  const { colors } = usePalette();
  const styles = useThemedStyles(stylesFactory);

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
      logoOpacity.value = withTiming(1, { duration: 0 });
      logoY.value = withTiming(0, { duration: 0 });
      contentOpacity.value = withTiming(1, { duration: 0 });
      contentY.value = withTiming(0, { duration: 0 });
      bottomOpacity.value = withTiming(1, { duration: 0 });
      bottomY.value = withTiming(0, { duration: 0 });
      return;
    }
    logoOpacity.value = withDelay(120, withTiming(1, { duration: 600 }));
    logoY.value = withDelay(
      120,
      withTiming(0, { duration: 600, easing: Easing.out(Easing.cubic) }),
    );
    contentOpacity.value = withDelay(260, withTiming(1, { duration: 700 }));
    contentY.value = withDelay(
      260,
      withTiming(0, { duration: 700, easing: Easing.out(Easing.cubic) }),
    );
    bottomOpacity.value = withDelay(460, withTiming(1, { duration: 650 }));
    bottomY.value = withDelay(
      460,
      withTiming(0, { duration: 650, easing: Easing.out(Easing.cubic) }),
    );
  }, [
    bottomOpacity,
    bottomY,
    contentOpacity,
    contentY,
    logoOpacity,
    logoY,
    reduceMotion,
  ]);

  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ translateY: logoY.value }],
  }));
  const contentStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
    transform: [{ translateY: contentY.value }],
  }));
  const bottomStyle = useAnimatedStyle(() => ({
    opacity: bottomOpacity.value,
    transform: [{ translateY: bottomY.value }],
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
      <SoftGlow style={styles.glowA} duration={15_000} />
      <SoftGlow style={styles.glowB} duration={19_000} />

      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        {/* Brand mark */}
        <Animated.View style={[styles.logoBlock, logoStyle]}>
          <View style={styles.logoTile} accessibilityLabel="Eeshara">
            <BrandNote />
          </View>
          <Text style={styles.brand}>EESHARA</Text>
        </Animated.View>

        {/* Manifesto */}
        <Animated.View style={[styles.content, contentStyle]}>
          <Text style={styles.heading} accessibilityRole="header">
            Your Music.{'\n'}
            <Text style={styles.headingAccent}>Your World.</Text>
          </Text>

          <Text style={styles.description}>
            Discover your favourite songs, explore new sounds and enjoy music without limits.
          </Text>

          <View style={styles.visualizer} accessibilityLabel="Now playing preview">
            {BAR_HEIGHTS.map((height, index) => (
              <VisualizerBar key={index} height={height} index={index} active={index === ACTIVE_BAR} />
            ))}
          </View>

          <Text style={styles.tagline}>FEEL EVERY BEAT.</Text>
        </Animated.View>

        {/* Action */}
        <Animated.View style={[styles.bottom, bottomStyle]}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Get Started"
            accessibilityState={{ disabled: !prefsReady, busy: !prefsReady }}
            disabled={!prefsReady}
            onPress={onGetStarted}
            style={[styles.cta, !prefsReady && styles.ctaBusy]}>
            {prefsReady ? (
              <>
                <Text style={styles.ctaLabel}>Get Started</Text>
                <Text style={styles.ctaArrow}>→</Text>
              </>
            ) : (
              <ActivityIndicator size="small" color={colors.onAccent} />
            )}
          </PressableScale>

          <Text style={styles.footer}>Made for music lovers ♡</Text>
        </Animated.View>
      </SafeAreaView>
    </View>
  );
}

/** The double-eighth-note mark, drawn as vectors (no glyph, no image). */
function BrandNote() {
  const { colors } = usePalette();
  return (
    <Svg width={26} height={30} viewBox="0 0 26 30">
      <Ellipse
        cx={6.6}
        cy={23.6}
        rx={4.7}
        ry={3.6}
        fill={colors.onAccent}
        transform="rotate(-16 6.6 23.6)"
      />
      <Ellipse
        cx={18.2}
        cy={21.1}
        rx={4.7}
        ry={3.6}
        fill={colors.onAccent}
        transform="rotate(-16 18.2 21.1)"
      />
      <Rect x={9.5} y={7} width={2.3} height={17.4} rx={1.15} fill={colors.onAccent} />
      <Rect x={21.1} y={4.5} width={2.3} height={17.4} rx={1.15} fill={colors.onAccent} />
      <Path d="M9.5 7.2 L23.4 4.7 L23.4 9.4 L9.5 11.9 Z" fill={colors.onAccent} />
    </Svg>
  );
}

/** One bar of the welcome visualizer, breathing around its centre. */
function VisualizerBar({
  height,
  index,
  active,
}: {
  height: number;
  index: number;
  active: boolean;
}) {
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(scale);
      scale.value = 1;
      return;
    }
    const low = 0.74 + (index % 3) * 0.06;
    const high = active ? 1.08 : 1.02;
    const duration = 880 + index * 70;
    scale.value = withDelay(
      index * 95,
      withRepeat(
        withSequence(
          withTiming(high, { duration, easing: Easing.inOut(Easing.sin) }),
          withTiming(low, { duration, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
        true,
      ),
    );
    return () => {
      cancelAnimation(scale);
    };
  }, [active, index, reduceMotion, scale]);

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: scale.value }],
  }));

  return (
    <Animated.View
      style={[styles.bar, active && styles.barActive, { height }, barStyle]}
    />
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
      width: 340,
      height: 340,
      top: -40,
      right: -150,
    },
    glowB: {
      width: 300,
      height: 300,
      bottom: 30,
      left: -160,
    },
    safe: {
      flex: 1,
      justifyContent: 'space-between',
      paddingHorizontal: spacing.xl,
    },
    logoBlock: {
      alignItems: 'center',
      marginTop: spacing.xxxl,
      gap: spacing.md,
    },
    logoTile: {
      width: 64,
      height: 64,
      borderRadius: 20,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    brand: {
      fontFamily: fonts.bodyBold,
      fontSize: 15,
      lineHeight: 18,
      letterSpacing: 5,
      color: c.text,
    },
    content: {
      alignItems: 'center',
      marginTop: -spacing.lg,
    },
    heading: {
      fontFamily: fonts.display,
      fontSize: 42,
      lineHeight: 50,
      letterSpacing: -1.2,
      color: c.text,
      textAlign: 'center',
    },
    headingAccent: {
      color: c.accent,
    },
    description: {
      fontFamily: fonts.body,
      fontSize: 15,
      lineHeight: 25,
      color: c.textSecondary,
      textAlign: 'center',
      marginTop: spacing.lg,
      paddingHorizontal: spacing.sm,
      maxWidth: 340,
    },
    visualizer: {
      height: 140,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      marginTop: spacing.xxl,
    },
    bar: {
      width: 7,
      borderRadius: 4,
      backgroundColor: withAlpha(c.accent, 0.24),
    },
    barActive: {
      backgroundColor: c.accent,
    },
    tagline: {
      fontFamily: fonts.bodyBold,
      fontSize: 11,
      lineHeight: 14,
      letterSpacing: 4,
      color: c.textSecondary,
      marginTop: spacing.lg,
      opacity: 0.8,
    },
    bottom: {
      alignItems: 'center',
      marginBottom: spacing.xxl,
    },
    cta: {
      width: '100%',
      maxWidth: 420,
      height: 58,
      borderRadius: 18,
      backgroundColor: c.accent,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      shadowColor: c.accent,
      shadowOpacity: 0.3,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: 10,
    },
    ctaBusy: {
      opacity: 0.7,
    },
    ctaLabel: {
      fontFamily: fonts.bodyBold,
      fontSize: 17,
      lineHeight: 22,
      color: c.onAccent,
    },
    ctaArrow: {
      fontFamily: fonts.bodyBold,
      fontSize: 18,
      lineHeight: 22,
      color: c.onAccent,
    },
    footer: {
      fontFamily: fonts.body,
      fontSize: 12,
      lineHeight: 16,
      color: c.textSecondary,
      marginTop: spacing.lg,
      opacity: 0.65,
    },
  });


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="index" />;
}
