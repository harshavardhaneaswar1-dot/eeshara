import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SymbolView } from 'expo-symbols';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fonts, layout, motion, radius, shadow, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

export type ToastTone = 'success' | 'warning' | 'error';
export type ToastFn = (message: string, tone?: ToastTone) => void;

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

/** App-wide confirmation toast — one message at a time, auto-dismissing. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<ToastTone>('success');
  const key = useRef(0);
  const [toastKey, setToastKey] = useState(0);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [message, toastKey]);

  const show = useCallback((text: string, nextTone: ToastTone = 'success') => {
    key.current += 1;
    setToastKey(key.current);
    setTone(nextTone);
    setMessage(text);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {message && (
        <Animated.View
          key={toastKey}
          pointerEvents="none"
          // Leaves the way it arrived — down toward the content it interrupted —
          // instead of dissolving in place. Exit stays ~20% faster than entry.
          entering={FadeInDown.duration(motion.entrance)}
          exiting={FadeOutDown.duration(motion.standard)}
          style={[styles.toast, { bottom: insets.bottom + layout.miniPlayer + spacing.sm }]}
          // Android announces polite live regions; iOS reads the alert role on
          // mount. Without one of these the message is silent.
          accessibilityRole="alert"
          accessibilityLiveRegion="polite">
          <SymbolView
            name={
              tone === 'error'
                ? { ios: 'xmark.circle.fill', android: 'error', web: 'error' }
                : tone === 'warning'
                  ? { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }
                  : { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
            }
            size={16}
            tintColor={
              tone === 'error' ? tc.danger : tone === 'warning' ? tc.amber : tc.success
            }
          />
          <Text style={styles.toastText}>{message}</Text>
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
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    ...shadow.bubble,
  },
  toastText: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
});
