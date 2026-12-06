import { SymbolView } from 'expo-symbols';
import { useEffect } from 'react';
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

import { PressableScale } from '@/components/pressable-scale';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

const BAR_HEIGHTS = [10, 16, 22, 14, 8] as const;
const BAR_DELAYS = [0, 120, 240, 80, 170] as const;
const BAR_DURATIONS = [620, 780, 700, 820, 660] as const;

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** One bar of the recording waveform; each runs its own UI-thread loop. */
function VoiceBar({ index, active }: { index: number; active: boolean }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(0.5);

  useEffect(() => {
    if (!active) {
      scale.value = withTiming(0.5, { duration: 180 });
      return;
    }
    if (reduceMotion) {
      scale.value = 0.8;
      return;
    }
    scale.value = withDelay(
      BAR_DELAYS[index],
      withRepeat(
        withSequence(
          withTiming(1, {
            duration: BAR_DURATIONS[index],
            easing: Easing.inOut(Easing.quad),
          }),
          withTiming(0.35, {
            duration: BAR_DURATIONS[index],
            easing: Easing.inOut(Easing.quad),
          }),
        ),
        -1,
        false,
      ),
    );
  }, [active, index, reduceMotion, scale]);

  const animated = useAnimatedStyle(() => ({
    transform: [{ scaleY: scale.value }],
  }));

  return (
    <Animated.View
      style={[
        styles.bar,
        { height: BAR_HEIGHTS[index], backgroundColor: active ? tc.accent : tc.textSecondary },
        animated,
      ]}
    />
  );
}

type VoiceStatusCardProps = {
  starting: boolean;
  recording: boolean;
  transcribing: boolean;
  durationMs: number;
  onStop: () => void;
};

/**
 * The recording surface above the composer: live waveform, elapsed time and a
 * real Stop control. Sits only in the voice states so the chat itself stays
 * unchanged.
 */
export function VoiceStatusCard({
  starting,
  recording,
  transcribing,
  durationMs,
  onStop,
}: VoiceStatusCardProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);

  const title = starting
    ? 'Opening the microphone…'
    : recording
      ? 'Listening'
      : 'Transcribing your voice note…';
  const meta = starting
    ? 'Getting ready'
    : recording
      ? `${formatDuration(durationMs)} · up to 1:00`
      : 'This takes a moment';

  return (
    <View
      style={[styles.card, recording && styles.cardLive]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={
        starting
          ? 'Opening the microphone'
          : recording
            ? `Recording voice message, ${formatDuration(durationMs)} elapsed. Stop button available.`
            : 'Transcribing your voice message'
      }>
      <View style={[styles.iconWrap, recording && styles.iconWrapLive]}>
        <SymbolView
          name={{ ios: 'mic.fill', android: 'mic', web: 'mic' }}
          size={18}
          tintColor={recording ? tc.onAccent : tc.accent}
        />
      </View>

      <View style={styles.textCol}>
        <View style={styles.titleRow}>
          {recording ? <View style={styles.liveDot} /> : null}
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
        </View>
        <View style={styles.metaRow}>
          <View style={styles.waveform} accessibilityElementsHidden>
            {BAR_HEIGHTS.map((_, index) => (
              <VoiceBar key={index} index={index} active={recording} />
            ))}
          </View>
          <Text style={styles.meta}>{meta}</Text>
        </View>
      </View>

      {recording ? (
        <PressableScale
          onPress={onStop}
          style={styles.stop}
          accessibilityRole="button"
          accessibilityLabel="Stop recording">
          <SymbolView
            name={{ ios: 'stop.fill', android: 'stop', web: 'stop' }}
            size={14}
            tintColor={tc.danger}
          />
          <Text style={styles.stopLabel}>Stop</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginHorizontal: spacing.md,
      marginBottom: spacing.sm,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.sm,
      borderRadius: radius.md2,
      borderWidth: 1,
      borderColor: c.hairline,
      backgroundColor: c.surface1,
      minHeight: 64,
    },
    cardLive: {
      borderColor: c.accentBorder,
      backgroundColor: c.surface2,
    },
    iconWrap: {
      width: 36,
      height: 36,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentFaint,
    },
    iconWrapLive: {
      backgroundColor: c.accent,
    },
    textCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
    },
    liveDot: {
      width: 7,
      height: 7,
      borderRadius: radius.pill,
      backgroundColor: c.danger,
    },
    title: {
      ...type.bodySemiBold,
      color: c.text,
      flexShrink: 1,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    waveform: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 2,
      height: 24,
    },
    bar: {
      width: 3,
      borderRadius: radius.pill,
      transformOrigin: '50% 100%',
    },
    meta: {
      ...type.caption,
      color: c.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    stop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs2,
      minWidth: 68,
      height: 44,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: c.dangerSoft,
      borderWidth: 1,
      borderColor: c.dangerBorder,
    },
    stopLabel: {
      ...type.button,
      color: c.danger,
    },
  });
