import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { PressableScale } from '@/components/pressable-scale';
import { fonts, icon as iconSize, motion, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type HeaderIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

type SectionHeaderProps = {
  title: string;
  caption?: string;
  /** Small gradient chip that gives each shelf its own identity. */
  icon?: HeaderIcon;
  seeAllLabel?: string;
  onSeeAll?: () => void;
};


function HeaderLink({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const nudge = useSharedValue(0);

  const nudgeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: nudge.value }],
  }));

  const poke = () => {
    if (reduceMotion) return;
    // Shared values are mutable by design — the compiler lint can't know that.
    // eslint-disable-next-line react-hooks/immutability
    nudge.value = withSequence(
      withTiming(3, { duration: motion.micro }),
      withTiming(0, { duration: motion.move }),
    );
  };

  return (
    <PressableScale
      onPress={onPress}
      onPressIn={poke}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}>
      <Animated.View style={nudgeStyle}>
        <Text style={styles.link}>
          {label}
          <Text style={styles.chevron}> ›</Text>
        </Text>
      </Animated.View>
    </PressableScale>
  );
}

export function SectionHeader({
  title,
  caption,
  icon,
  seeAllLabel = 'See all',
  onSeeAll,
}: SectionHeaderProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  // Shelf-identity chip: ambient wash → accent haze, following the palette.
  const chipGradient: [string, string] = [tc.ambientVioletSoft, tc.accentFaint];
  return (
    <View style={styles.row}>
      {icon && (
        <LinearGradient
          colors={chipGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.iconChip}>
          <SymbolView name={icon} size={15} tintColor={tc.accent} />
        </LinearGradient>
      )}
      <View style={styles.titleWrap}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {caption ? <Text style={styles.caption}>{caption}</Text> : null}
      </View>
      {onSeeAll && (
        <HeaderLink
          label={seeAllLabel}
          accessibilityLabel={`${seeAllLabel} — ${title}`}
          onPress={onSeeAll}
        />
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  iconChip: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...type.display,
    color: c.text,
  },
  caption: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  link: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.accent,
  },
  chevron: {
    fontSize: iconSize.sm,
  },
});
