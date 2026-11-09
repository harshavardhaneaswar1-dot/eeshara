import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, Keyframe } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { radius } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

/**
 * Branded launch overlay.
 *
 * The native splash is hidden only after this view has laid out, so there is
 * no white flash between the OS splash and the React tree. `brand-mark.png` is
 * a 256px copy of the app icon — rendering the 1024px icon here decoded ~4 MB
 * just to draw a 72px glyph.
 */
const DURATION = 600;

export function AnimatedSplashOverlay() {
  const styles = useThemedStyles(stylesFactory);
  const [animate, setAnimate] = useState(false);
  const [visible, setVisible] = useState(true);

  if (!visible) return null;

  const splashKeyframe = new Keyframe({
    0: {
      transform: [{ scale: 1 }],
      opacity: 1,
    },
    20: {
      opacity: 1,
    },
    70: {
      opacity: 0,
      easing: Easing.elastic(0.7),
    },
    100: {
      opacity: 0,
      transform: [{ scale: 1 }],
      easing: Easing.elastic(0.7),
    },
  });

  const image = (
    <>
      <View style={styles.halo} accessibilityElementsHidden importantForAccessibility="no" />
      <Image style={styles.mark} source={require('@/assets/images/brand-mark.png')} />
    </>
  );

  return animate ? (
    <Animated.View
      entering={splashKeyframe.duration(DURATION).withCallback((finished) => {
        'worklet';
        if (finished) {
          scheduleOnRN(setVisible, false);
        }
      })}
      style={styles.overlay}>
      {image}
    </Animated.View>
  ) : (
    <View
      onLayout={() => {
        SplashScreen.hideAsync().finally(() => {
          setAnimate(true);
        });
      }}
      style={styles.overlay}>
      {image}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: c.bg,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  halo: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: radius.pill,
    backgroundColor: c.accentSoft,
  },
  mark: {
    width: 96,
    height: 96,
    borderRadius: radius.lg,
  },
});
