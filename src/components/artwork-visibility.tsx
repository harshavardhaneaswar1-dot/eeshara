import { Image, type ImageProps } from 'expo-image';
import { useFocusEffect, useIsFocused } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

/**
 * Screen-scoped artwork switch.
 *
 * Album art is the biggest thing this app holds in native memory: one Home
 * visit kept 174 decoded bitmaps (20.7 MB) alive even after the app went to
 * the background. Closing a shelf's list frees its row views, but the pieces
 * are still exactly the ones the user can see, so the rule is:
 *
 *   - the screen on top may hold artwork;
 *   - a screen covered by another route may not;
 *   - the whole app may not while it is backgrounded.
 *
 * The 350 ms delay is for the push/pop slide: blanking immediately would
 * visibly erase the outgoing screen mid-animation. Returning shows instantly,
 * and every image reloads from the disk cache, so no network is involved.
 */
const HIDE_DELAY_MS = 350;

const ArtworkVisibleContext = createContext(true);

export function ArtworkVisibilityProvider({ children }: { children: ReactNode }) {
  const focused = useIsFocused();
  // Focus/app-state changes are subscribed as events (not synced from an
  // effect body), so showing artwork never causes a cascading render.
  const [visible, setVisible] = useState(focused);
  const focusedRef = useRef(focused);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current !== null) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const show = useCallback(() => {
    clearHideTimer();
    setVisible(true);
  }, [clearHideTimer]);

  const hideSoon = useCallback(() => {
    clearHideTimer();
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      setVisible(false);
    }, HIDE_DELAY_MS);
  }, [clearHideTimer]);

  const hideNow = useCallback(() => {
    clearHideTimer();
    setVisible(false);
  }, [clearHideTimer]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      show();
      return () => {
        focusedRef.current = false;
        hideSoon();
      };
    }, [show, hideSoon]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (focusedRef.current) show();
        return;
      }
      // Backgrounding frees now: the OS can pause timers at any moment, and a
      // blank recents thumbnail is a fair trade for not holding every bitmap.
      hideNow();
    });
    return () => {
      clearHideTimer();
      subscription.remove();
    };
  }, [show, hideNow, clearHideTimer]);

  return <ArtworkVisibleContext.Provider value={visible}>{children}</ArtworkVisibleContext.Provider>;
}

/**
 * Returns the URI only while the owning screen is visible. Components render
 * their normal "no artwork" fallback otherwise, which unmounts the native
 * image view and releases its bitmap immediately.
 *
 * Outside a provider this is a no-op, so shared rows keep working on any
 * screen that has not opted in.
 */
export function useVisibleArtwork(uri: string | undefined | null): string | undefined {
  const visible = useContext(ArtworkVisibleContext);
  return visible ? (uri ?? undefined) : undefined;
}

/**
 * Drop-in expo-image that disappears while the owning screen is hidden.
 * Use this in a screen component that itself sits ABOVE the provider (the
 * context is only readable by descendants). List rows should prefer the hook
 * so they can show their normal note fallback.
 */
export function VisibleArtworkImage({
  uri,
  ...props
}: Omit<ImageProps, 'source'> & { uri: string | undefined | null }) {
  const visible = useVisibleArtwork(uri);
  if (!visible) return null;
  return <Image source={{ uri: visible }} {...props} />;
}
