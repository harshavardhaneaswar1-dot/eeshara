import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { usePlayerActions, usePlayerPrefs } from '@/state/player';

const OPTIONS = [5, 10, 15, 30, 45, 60];

export function SleepTimerSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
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
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Dismiss sleep timer">
        <Pressable style={styles.sheet} accessibilityRole="menu">
          <View style={styles.head}>
            <SymbolView
              name={{ ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' }}
              size={20}
              tintColor={colors.accent}
            />
            <Text style={styles.title}>Sleep timer</Text>
          </View>
          <Text style={styles.body}>Playback stops automatically when the timer ends.</Text>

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
              placeholderTextColor={colors.textSecondary}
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
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    justifyContent: 'flex-end',
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  sheet: {
    borderRadius: radius.md,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    padding: spacing.lg,
    gap: spacing.md,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...type.heading,
    color: colors.text,
  },
  body: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  activeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  activeText: {
    ...type.bodySm,
    fontFamily: fonts.bodyMedium,
    color: colors.accent,
    flex: 1,
  },
  link: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accent,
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
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  optionWide: {
    minWidth: 150,
  },
  optionText: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: colors.text,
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
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    color: colors.text,
    fontSize: 14,
    fontFamily: fonts.body,
  },
  setButton: {
    height: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setButtonDisabled: {
    opacity: 0.4,
  },
  setLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accentInk,
  },
});
