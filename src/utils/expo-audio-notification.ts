/**
 * Typed bridge to the expo-audio additions applied by
 * `patches/expo-audio+58.0.12.patch`.
 *
 * SDK 58 shipped most of the old 57.0.5 patch upstream (skip-button options,
 * the session callback plumbing, the metadata-update path), but upstream still
 * gates track skipping behind a native `AudioPlaylist`. This app's queue lives
 * in JS on a bare `AudioPlayer`, so the port makes `AudioPlayer` delegate skip
 * requests to JS, mirrors shuffle/repeat into the session, and reports the real
 * duration so the notification stops showing 00:00. `AudioMetadata` /
 * `AudioEvents` are exported as type aliases, which cannot be merge-augmented —
 * hence these casts.
 *
 * Every helper degrades to a no-op when the patch is absent, so the app keeps
 * working either way; it just loses the extra notification buttons.
 */
import type { AudioPlayer } from 'expo-audio';

import type { RepeatMode } from '@/state/player';

/** Fields the patch adds to the notification metadata. */
type PatchedMetadata = {
  title?: string;
  artist?: string;
  albumTitle?: string;
  artworkUrl?: string;
  duration?: number;
};

/** Fields the patch adds to `AudioLockScreenOptions`. */
type PatchedLockScreenOptions = {
  showSeekForward?: boolean;
  showSeekBackward?: boolean;
  showNextTrack?: boolean;
  showPreviousTrack?: boolean;
  showShuffle?: boolean;
  showRepeat?: boolean;
};

/** Remote-control events emitted by the patched native session. */
type RemoteEvents = {
  onRemoteNextTrack?: (payload: Record<string, unknown>) => void;
  onRemotePreviousTrack?: (payload: Record<string, unknown>) => void;
  onRemoteShuffle?: (payload: Record<string, unknown>) => void;
  onRemoteRepeat?: (payload: Record<string, unknown>) => void;
};

/** Registers this player as the active lock-screen/notification session. */
export function activateForLockScreen(
  player: AudioPlayer,
  metadata: PatchedMetadata,
  options: PatchedLockScreenOptions,
): void {
  player.setActiveForLockScreen(
    true,
    metadata,
    options as Parameters<AudioPlayer['setActiveForLockScreen']>[2],
  );
}

/** Pushes updated metadata (including duration) to the active session. */
export function updateLockScreenMetadata(player: AudioPlayer, metadata: PatchedMetadata): void {
  player.updateLockScreenMetadata(
    metadata as Parameters<AudioPlayer['updateLockScreenMetadata']>[0],
  );
}

/** Mirrors shuffle state into the session so the notification can render it. */
export function setSessionShuffle(player: AudioPlayer, enabled: boolean): void {
  (player as unknown as { setShuffleModeEnabled?: (v: boolean) => void }).setShuffleModeEnabled?.(
    enabled,
  );
}

/** Mirrors repeat mode into the session so the notification can render it. */
export function setSessionRepeat(player: AudioPlayer, mode: RepeatMode): void {
  (player as unknown as { setRepeatMode?: (m: string) => void }).setRepeatMode?.(mode);
}

/**
 * Subscribes to the patched remote-control events. Unknown event names are
 * dropped rather than throwing, so an unpatched player yields no subscriptions.
 */
export function addRemoteControlListeners(
  player: AudioPlayer,
  handlers: {
    onNext?: () => void;
    onPrevious?: () => void;
    onShuffle?: () => void;
    onRepeat?: () => void;
  },
): { remove: () => void } {
  const remote = player as unknown as RemoteEvents & {
    addListener(event: string, handler: (payload: Record<string, unknown>) => void): {
      remove: () => void;
    };
  };

  const pairs: [keyof RemoteEvents, (() => void) | undefined][] = [
    ['onRemoteNextTrack', handlers.onNext],
    ['onRemotePreviousTrack', handlers.onPrevious],
    ['onRemoteShuffle', handlers.onShuffle],
    ['onRemoteRepeat', handlers.onRepeat],
  ];

  const subs = pairs
    .filter((pair): pair is [keyof RemoteEvents, () => void] => Boolean(pair[1]))
    .map(([event, handler]) => remote.addListener(event, handler));

  return {
    remove: () => {
      for (const sub of subs) sub.remove();
    },
  };
}
