import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SymbolView } from 'expo-symbols';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';

import { colors, fonts, motion, radius, shadow, spacing, type } from '@/constants/tokens';

type ToastTone = 'success' | 'warning';
type ToastFn = (message: string, tone?: ToastTone) => void;

const ToastContext = createContext<ToastFn>(() => {});

export function useToast(): ToastFn {
  return useContext(ToastContext);
}

/** App-wide confirmation toast — one message at a time, auto-dismissing. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<ToastTone>('success');
  const key = useRef(0);
  const [toastKey, setToastKey] = useState(0);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 2000);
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
          entering={FadeInDown.duration(motion.entrance)}
          exiting={FadeOut.duration(motion.standard)}
          style={styles.toast}>
          <SymbolView
            name={
              tone === 'warning'
                ? { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }
                : { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
            }
            size={16}
            tintColor={tone === 'warning' ? colors.amber : colors.accent}
          />
          <Text style={styles.toastText}>{message}</Text>
        </Animated.View>
      )}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    bottom: spacing.xl,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    ...shadow.bubble,
  },
  toastText: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: colors.text,
  },
});
