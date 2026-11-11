import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AnimatedSheet } from '@/components/animated-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { usePlayerActions, usePlayerPrefs } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

const OPTIONS = [5, 10, 15, 30, 45, 60];

export function SleepTimerSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  // Prefs and actions only — the sheet stays mounted even when hidden, so it
  // must not subscribe to the once-per-second transport slice.
  const { setSleepTimer, setSleepEndOfTrack, clearSleepTimer } = usePlayerActions();
  const { sleepUntil, sleepEndOfTrack } = usePlayerPrefs();
  const ticking = visible && sleepUntil !== null;
  const now = useNow(5_000, ticking);
  const remainingMs =
    sleepUntil !== null && ticking && now > 0 ? Math.max(sleepUntil - now, 0) : null;
  const [custom, setCustom] = useState('');

  const choose = (minutes: number) => {
    setSleepTimer(minutes);
    onClose();
  };

  const chooseCustom = () => {
    const minutes = Math.round(Number(custom));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 480) return;
    setCustom('');
    choose(minutes);
  };
  const customMinutes = Math.round(Number(custom));
  const customValid =
    custom.trim().length > 0 &&
    Number.isFinite(customMinutes) &&
    customMinutes >= 1 &&
    customMinutes <= 480;

  const chooseEndOfTrack = () => {
    setSleepEndOfTrack();
    onClose();
  };

  return (
    <AnimatedSheet visible={visible} onClose={onClose}>
      <View style={styles.head}>
        <SymbolView
          name={{ ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' }}
          size={20}
          tintColor={tc.accent}
        />
        <Text style={styles.title}>Sleep timer</Text>
      </View>
      <Text style={styles.body}>
        Playback stops automatically when the timer ends. Timed sessions fade out over their final
        minute.
      </Text>

      {(remainingMs !== null || sleepEndOfTrack) && (
        <View style={styles.activeRow}>
          <Text style={styles.activeText}>
            {sleepEndOfTrack
              ? 'Active — stops at end of track'
              : `Active — ${Math.ceil((remainingMs ?? 0) / 60000)} min left`}
          </Text>
          <PressableScale
            onPress={() => {
              clearSleepTimer();
              onClose();
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Turn off sleep timer">
            <Text style={styles.link}>Turn off</Text>
          </PressableScale>
        </View>
      )}

      <View style={styles.options}>
        {OPTIONS.map((minutes) => (
          <PressableScale
            key={minutes}
            onPress={() => choose(minutes)}
            hitSlop={10}
            style={styles.option}
            accessibilityRole="button"
            accessibilityLabel={`Stop playback in ${minutes} minutes`}>
            <Text style={styles.optionText}>{minutes} min</Text>
          </PressableScale>
        ))}
        <PressableScale
          onPress={chooseEndOfTrack}
          hitSlop={10}
          style={[styles.option, styles.optionWide]}
          accessibilityRole="button"
          accessibilityLabel="Stop playback at end of current track">
          <Text style={styles.optionText}>End of track</Text>
        </PressableScale>
      </View>

      <View style={styles.customRow}>
        <TextInput
          value={custom}
          onChangeText={setCustom}
          placeholder="Custom minutes"
          placeholderTextColor={tc.textSecondary}
          keyboardType="number-pad"
          maxLength={3}
          returnKeyType="done"
          onSubmitEditing={chooseCustom}
          style={styles.input}
          accessibilityLabel="Custom sleep timer minutes"
        />
        <PressableScale
          onPress={chooseCustom}
          hitSlop={10}
          style={[styles.setButton, !customValid && styles.setButtonDisabled]}
          disabled={!customValid}
          accessibilityRole="button"
          accessibilityLabel="Set custom sleep timer">
          <Text style={styles.setLabel}>Set</Text>
        </PressableScale>
      </View>
    </AnimatedSheet>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...type.heading,
    color: c.text,
  },
  body: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  activeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: c.accentSoft,
    borderWidth: 1,
    borderColor: c.accent,
  },
  activeText: {
    ...type.bodySm,
    fontFamily: fonts.bodyMedium,
    color: c.accent,
    flex: 1,
  },
  link: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.accent,
  },
  options: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  option: {
    flexGrow: 1,
    minWidth: 72,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  optionWide: {
    minWidth: 150,
  },
  optionText: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  customRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    height: 46,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.body,
  },
  setButton: {
    height: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setButtonDisabled: {
    opacity: 0.4,
  },
  setLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.accentInk,
  },
});
