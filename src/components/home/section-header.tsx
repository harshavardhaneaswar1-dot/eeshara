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
import { colors, fonts, motion, radius, spacing, type } from '@/constants/tokens';

type HeaderIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

type SectionHeaderProps = {
  title: string;
  caption?: string;
  /** Small gradient chip that gives each shelf its own identity. */
  icon?: HeaderIcon;
  seeAllLabel?: string;
  onSeeAll?: () => void;
  onClear?: () => void;
  clearLabel?: string;
};

const CHIP_GRADIENT: [string, string] = [colors.ambientVioletSoft, colors.accentFaint];

function HeaderLink({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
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
  onClear,
  clearLabel = 'Clear',
}: SectionHeaderProps) {
  return (
    <View style={styles.row}>
      {icon && (
        <LinearGradient
          colors={CHIP_GRADIENT}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.iconChip}>
          <SymbolView name={icon} size={15} tintColor={colors.accent} />
        </LinearGradient>
      )}
      <View style={styles.titleWrap}>
        <Text style={styles.title}>{title}</Text>
        {caption ? <Text style={styles.caption}>{caption}</Text> : null}
      </View>
      {onSeeAll && (
        <HeaderLink
          label={seeAllLabel}
          accessibilityLabel={`${seeAllLabel} — ${title}`}
          onPress={onSeeAll}
        />
      )}
      {onClear && (
        <HeaderLink
          label={clearLabel}
          accessibilityLabel={`${clearLabel} — ${title}`}
          onPress={onClear}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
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
    color: colors.text,
  },
  caption: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  link: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accent,
  },
  chevron: {
    fontSize: 16,
  },
});
