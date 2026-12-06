import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { radius, shadow, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type SurfaceProps = {
  children: ReactNode;
  /** `outline` uses a border; `raised` uses a shadow. Never both. */
  elevation?: 'flat' | 'outline' | 'raised';
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
};

type ListGroupProps = {
  children: ReactNode;
  /** Optional label above the group. */
  title?: string;
  style?: StyleProp<ViewStyle>;
};

/**
 * A flat run of related rows. One surface, one set of inset hairlines — no
 * outlined group wrapped around outlined rows.
 */
export function ListGroup({ children, title, style }: ListGroupProps) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={style}>
      {title ? (
        <Text style={styles.groupTitle} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      <View style={styles.group}>
        {Children.toArray(children).map((child, index) => (
          <Fragment key={index}>
            {index > 0 ? <View style={styles.separator} /> : null}
            {child}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * Card container.
 *
 * `overflow: hidden` lives on the inner clip view, never on the shadow node:
 * iOS draws a shadow outside the view's bounds, so clipping the shadow-owner
 * erased it entirely and `raised` rendered identical to `flat`.
 */
export function Surface({
  children,
  elevation = 'flat',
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
  groupTitle: {
    ...type.sectionTitle,
    color: c.text,
    marginBottom: spacing.sm,
  },
  group: {
    backgroundColor: c.surface1,
    borderRadius: radius.r14,
    overflow: 'hidden',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.hairline,
    marginLeft: spacing.lg,
  },
});
