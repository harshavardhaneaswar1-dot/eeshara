import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { radius, shadow, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type SurfaceProps = {
  children: ReactNode;
  /** `outline` uses a border; `raised` uses a shadow. Never both. */
  elevation?: 'flat' | 'outline' | 'raised';
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * Card container.
 *
 * `overflow: hidden` lives on the inner clip view, never on the shadow node:
 * iOS draws a shadow outside the view's bounds, so clipping the shadow-owner
 * erased it entirely and `raised` rendered identical to `flat`.
 */
export function Surface({
  children,
  elevation = 'outline',
  padded = true,
  style,
}: SurfaceProps) {
  const styles = useThemedStyles(stylesFactory);
  const card = (
    <View
      style={[
        styles.base,
        padded && styles.padded,
        elevation === 'outline' && styles.outline,
        style,
      ]}>
      {children}
    </View>
  );

  if (elevation !== 'raised') return card;

  return <View style={styles.raised}>{card}</View>;
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  base: {
    backgroundColor: c.surface1,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  raised: {
    borderRadius: radius.md,
    ...shadow.floating,
  },
  padded: {
    padding: spacing.lg,
  },
  outline: {
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
});
