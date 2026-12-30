import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { AnimatedSheet } from '@/components/animated-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { control, fonts, icon, radius, spacing, type } from '@/constants/tokens';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';
import { haptics } from '@/utils/haptics';

/** Presets offered by the speed sheet. */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** Compact chip text: `1×`, `1.5×`, `0.75×`. */
export function formatPlaybackRate(rate: number): string {
  return `${Number.isInteger(rate) ? rate.toFixed(0) : rate}×`;
}

/** Spoken form for accessibility labels. */
export function describePlaybackRate(rate: number): string {
  return rate === 1 ? 'normal' : `${formatPlaybackRate(rate).replace('×', '')} times`;
}

type PlaybackSpeedSheetProps = {
  visible: boolean;
  rate: number;
  onSelect: (rate: number) => void;
  onClose: () => void;
};

/**
 * Playback-speed picker. Kept outside the player screen so the provider's
 * prefs/actions hooks are the only subscription this mostly-hidden sheet has;
 * it never re-renders with the 1 Hz transport clock.
 */
export function PlaybackSpeedSheet({
  visible,
  rate,
  onSelect,
  onClose,
}: PlaybackSpeedSheetProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);

  const choose = (value: number) => {
    // PressableScale's default tick is disabled below — a selection tick is
    // the documented feedback for choosing a speed.
    haptics.light();
    onSelect(value);
    onClose();
  };

  return (
    <AnimatedSheet visible={visible} onClose={onClose}>
      <View style={styles.head}>
        <SymbolView
          name={{ ios: 'speedometer', android: 'speed', web: 'speed' }}
          size={icon.md}
          tintColor={tc.accent}
        />
        <Text style={styles.title} accessibilityRole="header">
          Playback speed
        </Text>
        <Text
          style={styles.current}
          accessibilityLabel={`Current speed ${describePlaybackRate(rate)}`}>
          {formatPlaybackRate(rate)}
        </Text>
      </View>
      <Text style={styles.body}>Applies to the current song and everything after it.</Text>

      <View style={styles.options}>
        {PLAYBACK_RATES.map((value) => {
          const active = Math.abs(rate - value) < 0.001;
          return (
            <PressableScale
              key={value}
              onPress={() => choose(value)}
              haptic={false}
              hitSlop={6}
              style={[styles.option, active && styles.optionActive]}
              accessibilityRole="button"
              accessibilityLabel={`Playback speed, ${describePlaybackRate(value)}`}
              accessibilityState={{ selected: active }}>
              {active ? (
                <SymbolView
                  name={{ ios: 'checkmark', android: 'check', web: 'check' }}
                  size={icon.xs}
                  tintColor={tc.accent}
                />
              ) : null}
              <Text style={[styles.optionText, active && styles.optionTextActive]}>
                {formatPlaybackRate(value)}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      <Text style={styles.note}>1× is normal speed. Pitch is corrected at every rate.</Text>
    </AnimatedSheet>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    head: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    title: {
      ...type.heading,
      color: c.text,
      flex: 1,
    },
    current: {
      ...type.bodyMedium,
      color: c.accent,
      fontVariant: ['tabular-nums'],
    },
    body: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    options: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    option: {
      flexGrow: 1,
      minWidth: 80,
      height: control.touch,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
      borderRadius: radius.md2,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    optionActive: {
      backgroundColor: c.accentSoft,
      borderColor: c.accent,
    },
    optionText: {
      ...type.bodyMedium,
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    optionTextActive: {
      fontFamily: fonts.bodySemiBold,
      color: c.accent,
    },
    note: {
      ...type.bodySm,
      color: c.textSecondary,
    },
  });
