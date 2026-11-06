import { Alert, Platform } from 'react-native';

type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Tints the confirm action red on iOS and native Android dialogs. */
  destructive?: boolean;
};

/**
 * Cross-platform destructive confirmation.
 *
 * `Alert.alert` is a no-op in react-native-web (the module exports an empty
 * function), so every confirmation written against it silently does nothing
 * in the browser. This wraps the platform primitive each target actually has:
 * `window.confirm` on web, `Alert.alert` on native.
 *
 * Resolves `true` only when the user affirms. Dismissing (back button, tapping
 * outside, cancel) resolves `false`.
 */
export function confirm({
  title,
  message,
  confirmLabel = 'OK',
  cancelLabel = 'Cancel',
  destructive = false,
}: ConfirmOptions): Promise<boolean> {
  if (Platform.OS === 'web') {
    const webConfirm = (globalThis as { confirm?: (text?: string) => boolean }).confirm;
    if (typeof webConfirm !== 'function') return Promise.resolve(false);
    return Promise.resolve(webConfirm(message ? `${title}\n\n${message}` : title));
  }

  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: cancelLabel, style: 'cancel', onPress: () => resolve(false) },
        {
          text: confirmLabel,
          style: destructive ? 'destructive' : 'default',
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
