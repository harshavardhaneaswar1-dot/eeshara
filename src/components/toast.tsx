import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SymbolView } from 'expo-symbols';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fonts, layout, motion, radius, shadow, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

export type ToastTone = 'success' | 'warning' | 'error';

/** A single trailing button — Undo is the reason this exists. */
export type ToastAction = {
  label: string;
  onPress: () => void;
};

export type ToastOptions = {
  tone?: ToastTone;
  action?: ToastAction;
  /** Override the auto-dismiss delay in ms. */
  duration?: number;
};

/**
 * `toast(message)` and `toast(message, 'error')` keep working; pass an options
 * object only when the toast needs an action or a custom dwell.
 */
export type ToastFn = (message: string, options?: ToastTone | ToastOptions) => void;

type ToastState = {
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  duration: number;
};

const ToastContext = createContext<ToastFn>(() => {});

export function useToast(): ToastFn {
  return useContext(ToastContext);
}

/**
 * How long a message stays up. 2 s was too short to read a full sentence and
 * far too short for a screen-reader user, who hears the announcement after the
 * visual toast has already gone.
 */
const TOAST_MS = 4000;

/**
 * Actionable toasts linger: Material's guidance for a snackbar with an action
 * is 5–10 s, and the extra time is what lets a screen-reader user swipe to the
 * button before the bar leaves. Undo is the whole point of the toast here.
 */
const TOAST_ACTION_MS = 7000;

/** App-wide confirmation toast — one message at a time, auto-dismissing. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [current, setCurrent] = useState<ToastState | null>(null);
  const [toastKey, setToastKey] = useState(0);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!current) return;
    const t = setTimeout(() => setCurrent(null), current.duration);
    return () => clearTimeout(t);
  }, [current]);

  const show = useCallback((text: string, options: ToastTone | ToastOptions = 'success') => {
    const resolved: ToastOptions = typeof options === 'string' ? { tone: options } : options;
    setToastKey((key) => key + 1);
    setCurrent({
      message: text,
      tone: resolved.tone ?? 'success',
      action: resolved.action,
      duration: resolved.duration ?? (resolved.action ? TOAST_ACTION_MS : TOAST_MS),
    });
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {current && (
        <Animated.View
          key={toastKey}
          // The bar itself is a pass-through; only the action button takes
          // touches, so an actionable toast never blocks the screen behind it.
          pointerEvents="box-none"
          // Leaves the way it arrived — down toward the content it interrupted —
          // instead of dissolving in place. Exit stays ~20% faster than entry.
          entering={FadeInDown.duration(motion.entrance)}
          exiting={FadeOutDown.duration(motion.standard)}
          style={[
            styles.toast,
            { bottom: insets.bottom + layout.miniPlayer + spacing.sm },
            current.action && styles.toastWithAction,
          ]}
          // Android announces polite live regions; iOS reads the alert role on
          // mount. Without one of these the message is silent.
          accessibilityRole="alert"
          accessibilityLiveRegion="polite">
          <SymbolView
            name={
              current.tone === 'error'
                ? { ios: 'xmark.circle.fill', android: 'error', web: 'error' }
                : current.tone === 'warning'
                  ? { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }
                  : { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
            }
            size={16}
            tintColor={
              current.tone === 'error'
                ? tc.danger
                : current.tone === 'warning'
                  ? tc.amber
                  : tc.success
            }
          />
          <Text numberOfLines={3} style={styles.toastText}>
            {current.message}
          </Text>
          {current.action && (
            <Pressable
              onPress={() => {
                const action = current.action;
                // Dismiss first: the action may open a screen, and the bar
                // should never outlive the operation it offered to undo.
                setCurrent(null);
                action?.onPress();
              }}
              hitSlop={8}
              style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
              accessibilityRole="button"
              accessibilityLabel={current.action.label}>
              <Text style={styles.actionText}>{current.action.label}</Text>
            </Pressable>
          )}
        </Animated.View>
      )}
    </ToastContext.Provider>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    maxWidth: '92%',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    ...shadow.bubble,
  },
  // The button carries its own horizontal padding, so the bar's right inset
  // shrinks to keep the whole pill visually balanced.
  toastWithAction: {
    paddingRight: spacing.sm,
  },
  toastText: {
    ...type.body,
    flexShrink: 1,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  action: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: c.accentFaint,
  },
  actionPressed: {
    opacity: 0.7,
  },
  actionText: {
    ...type.bodySemiBold,
    color: c.accent,
  },
});
