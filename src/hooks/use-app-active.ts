import { useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/**
 * True while the app is in the foreground.
 *
 * Ambience that never ends should not keep drawing frames behind a locked
 * screen or a backgrounded app. `currentState` can still be `unknown` on the
 * very first frame, so only an explicit `background` counts as inactive.
 */
export function useAppActive(): boolean {
  const [active, setActive] = useState(() => AppState.currentState !== 'background');

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state: AppStateStatus) => {
      setActive(state !== 'background');
    });
    return () => subscription.remove();
  }, []);

  return active;
}
