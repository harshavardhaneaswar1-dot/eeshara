import { useEffect } from 'react';
import { AppState } from 'react-native';

import { openRecentFile } from '@/components/files/file-meta';
import { consumeIncomingFile, subscribeToIncomingFiles } from '@/state/recent-files';

/**
 * Turns an Android "Open with" or Share intent into a viewer route.
 *
 * A cold start reads the launch intent once the root layout is mounted; a
 * running app is notified by the native module. AppState is a third safety
 * net: some launchers deliver the intent around the same time the activity
 * resumes, and the native consume call is idempotent.
 */
export function IncomingFileHandler() {
  useEffect(() => {
    let mounted = true;
    let busy = false;

    const openPending = async () => {
      if (busy) return;
      busy = true;
      try {
        const file = await consumeIncomingFile();
        if (!mounted || !file) return;
        openRecentFile(file);
      } finally {
        busy = false;
      }
    };

    void openPending();
    const incoming = subscribeToIncomingFiles(() => {
      void openPending();
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void openPending();
      }
    });

    return () => {
      mounted = false;
      incoming?.remove();
      appState.remove();
    };
  }, []);

  return null;
}
