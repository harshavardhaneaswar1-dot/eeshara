import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * Thin, fire-and-forget haptics wrapper.
 *
 * Every buzz in the app goes through here so the rules live in one place:
 * no-ops on web, swallows native errors (simulators, denied permission),
 * and can be disabled globally (settings / reduced experience).
 */

let enabled = true;

export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

function live(): boolean {
  return enabled && Platform.OS !== 'web';
}

export const haptics = {
  /** Light selection tick — chips, tabs, toggles, scrub snap. */
  select(): void {
    if (live()) void Haptics.selectionAsync().catch(() => {});
  },
  /** Light impact — play/pause, next/prev, small presses. */
  light(): void {
    if (live()) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  },
  /** Medium impact — confirmations, removals, drag drop. */
  medium(): void {
    if (live()) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  },
  /** Success notification — save, sleep timer set, queue added. */
  success(): void {
    if (live())
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  },
  /** Warning notification — quota limit, soft alerts. */
  warning(): void {
    if (live())
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  },
  /** Error notification — invalid API key, failure. */
  error(): void {
    if (live())
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  },
} as const;
