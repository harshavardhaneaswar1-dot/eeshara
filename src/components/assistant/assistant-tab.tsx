import type { DocumentPickerAsset } from 'expo-document-picker';
import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Dimensions,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  NoApiKeysError,
  requestChatReply,
  type ChatAttachment,
  type ChatMusicResult,
  type ChatMusicSearchResult,
  type ChatMusicState,
  type ChatMusicTrack,
  type ChatPlaybackAction,
  type ChatPlaybackResult,
  type ChatQueueResult,
  type ChatToolStatus,
} from '@/api/chat-ai';
import { prepareChatAttachment } from '@/api/chat-attachments';
import { resolveMusicLink } from '@/api/music-link';
import type { Track } from '@/api/types';
import { searchYouTube } from '@/api/youtube';
import { AnimatedSheet } from '@/components/animated-sheet';
import { MarkdownText } from '@/components/markdown-text';
import { ModelPicker } from '@/components/model-picker';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { useToast } from '@/components/toast';
import { colors, fonts, layout, motion, radius, shadow, spacing, type } from '@/constants/tokens';
import { runSearch } from '@/hooks/use-track-search';
import {
  PROVIDERS,
  getAllApiKeys,
  getAvailableApiKeys,
  type ProviderKeys,
} from '@/state/api-keys';
import {
  createChatSessionId,
  deleteChatSession,
  loadChatSessions,
  saveChatSession,
  type ChatSession,
  type ChatSessionMessage,
} from '@/state/chat-sessions';
import {
  NVIDIA_MODEL_ID,
  loadChatModel,
  saveChatModel,
  type ChatModelId,
} from '@/state/model-choice';
import { usePlayerActions } from '@/state/player';
import { haptics } from '@/utils/haptics';
import { normalizeText } from '@/utils/track-text';
import { confirm } from '@/utils/confirm';

type ChatMessage = ChatSessionMessage;

/** Approximate 2,000-token history budget, using four characters per token. */
const MAX_CHAT_HISTORY_CHARS = 2000 * 4;

/**
 * Trim visible history from the oldest side. The newest message is always
 * kept, even when it alone exceeds the budget.
 */
function trimChatHistory(messages: ChatMessage[]): ChatMessage[] {
  const kept: ChatMessage[] = [];
  let chars = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) break;
    const cost = message.text.length;
    if (kept.length > 0 && chars + cost > MAX_CHAT_HISTORY_CHARS) break;
    kept.unshift(message);
    chars += cost;
  }
  return kept;
}

/** The empty-conversation greeting; also restored by the sheet's New chat. */
const CHAT_WELCOME: ChatMessage = {
  role: 'bot',
  text:
    'Hey — what are we listening to?\n\n' +
    'Name a song, a **mood**, or a *film*, or paste a link. I can play it, queue it, ' +
    'skip it, and pull the lyrics.',
};

/** Chat composer: drafts grow to four lines, then the field scrolls. */
const CHAT_INPUT_LINE_HEIGHT = 22;
const CHAT_INPUT_LINES = 4;
const CHAT_INPUT_MAX_HEIGHT = CHAT_INPUT_LINE_HEIGHT * CHAT_INPUT_LINES + 20;

/** One pick can carry up to seven attachments. */
const MAX_UPLOAD_FILES = 7;

function formatFileSize(bytes?: number): string {
  if (bytes == null) return '';
  return bytes >= 1024 * 1024
    ? ` · ${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : ` · ${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "https://www.example.com/page" → "example.com" for the reading status row. */
function formatHost(url: string): string {
  const match = /^https?:\/\/([^/]+)/i.exec(url);
  return match ? match[1].replace(/^www\./i, '') : url;
}

function toChatTrack(track: Track): ChatMusicTrack {
  return { title: track.title, artist: track.artist, source: track.source };
}

function toolStatusText(status: ChatToolStatus): string {
  if (status.kind === 'search') {
    return `Searching the web for “${status.query}”…`;
  }
  if (status.kind === 'catalog') {
    return `Searching the catalog for “${status.query}”…`;
  }
  if (status.kind === 'youtube') {
    return `Searching YouTube for “${status.query}”…`;
  }
  if (status.kind === 'movie') {
    return `Looking up songs from “${status.query}”…`;
  }
  if (status.kind === 'read') {
    return `Opening ${formatHost(status.url)}…`;
  }
  if (status.kind === 'lyrics') {
    return 'Fetching the lyrics…';
  }
  if (status.kind === 'state') {
    return 'Reading the player state…';
  }
  if (status.kind === 'control') {
    const labels: Record<string, string> = {
      pause: 'Pausing…',
      resume: 'Resuming…',
      next: 'Skipping ahead…',
      previous: 'Going back…',
      seek: 'Seeking…',
      volume: 'Changing volume…',
      remove: 'Removing from the queue…',
      clear_queue: 'Clearing the queue…',
    };
    return labels[status.action] ?? 'Controlling playback…';
  }
  if (status.kind === 'queue') {
    if (status.title) {
      if (status.started) {
        return status.count
          ? `Playing “${status.title}” (${status.count} ${
              status.count === 1 ? 'song' : 'songs'
            })…`
          : `Playing “${status.title}”…`;
      }
      return status.count
        ? `Added “${status.title}” (${status.count} ${
            status.count === 1 ? 'song' : 'songs'
          }) to the queue`
        : `Added “${status.title}” to the queue`;
    }
    return status.position === 'next'
      ? 'Queueing to play next…'
      : 'Adding to the queue…';
  }
  if (status.title) {
    return status.count
      ? `Playing “${status.title}” (${status.count} ${
          status.count === 1 ? 'song' : 'songs'
        })…`
      : `Playing “${status.title}”…`;
  }
  return 'Starting playback…';
}

/** One tile in the assistant sheet's 2×2 action grid. */
function SheetAction({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: ComponentProps<typeof SymbolView>['name'];
  onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      style={styles.sheetAction}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <View style={styles.sheetActionIcon}>
        <SymbolView name={icon} size={16} tintColor={colors.accent} />
      </View>
      <Text style={styles.sheetActionLabel}>{label}</Text>
    </PressableScale>
  );
}

export function AssistantTab() {
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<ChatMessage[]>([CHAT_WELCOME]);
  // True while a provider request is in flight — drives the typing row and
  // blocks a second send until the reply lands.
  const [busy, setBusy] = useState(false);
  // The tool the assistant is currently running, if any.
  const [toolStatus, setToolStatus] = useState<ChatToolStatus | null>(null);
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [activeSessionId, setActiveSessionId] = useState(createChatSessionId);
  // Persisted conversations, newest first — the sheet's Recent chats list.
  const [recentSessions, setRecentSessions] = useState<ChatSession[]>([]);
  const [draft, setDraft] = useState('');
  const [modelChoice, setModelChoice] = useState<ChatModelId>('auto');
  const [lastModel, setLastModel] = useState<ChatModelId | null>(null);
  const [apiKeys, setApiKeys] = useState<ProviderKeys | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<DocumentPickerAsset[]>([]);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const logRef = useRef<ScrollView | null>(null);
  // Auto-follow: new content sticks to the bottom only while the reader is
  // already there. Scrolling up pauses follow and surfaces the jump button.
  const atBottomRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);

  const player = usePlayerActions();
  const toast = useToast();

  const handleChatScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom =
      contentSize.height - layoutMeasurement.height - contentOffset.y;
    const atBottom = distanceFromBottom < 64;
    if (atBottom === atBottomRef.current) return;
    atBottomRef.current = atBottom;
    setShowScrollDown(!atBottom);
  };

  const scrollChatToEnd = useCallback(() => {
    atBottomRef.current = true;
    setShowScrollDown(false);
    logRef.current?.scrollToEnd({ animated: true });
  }, []);

  // Returning to the tab should land on the newest message instead of a stale
  // "scrolled up" state.
  useFocusEffect(
    useCallback(() => {
      atBottomRef.current = true;
      const frame = requestAnimationFrame(() => {
        setShowScrollDown(false);
        logRef.current?.scrollToEnd({ animated: false });
      });
      return () => cancelAnimationFrame(frame);
    }, []),
  );

  useEffect(() => {
    if (!busy || !toolStatus) return;
    AccessibilityInfo.announceForAccessibility(toolStatusText(toolStatus));
  }, [busy, toolStatus]);

  // The app ships edge-to-edge, so the window never resizes for the IME.
  // The screen already ends above the native tab bar; subtract that plus the
  // system inset so the composer lands exactly on the keyboard's top edge.
  const [kbHeight, setKbHeight] = useState(0);
  useEffect(() => {
    const applyMetrics = (event: {
      endCoordinates?: { height?: number; screenY?: number };
    }) => {
      const height = event.endCoordinates?.height ?? 0;
      const screenY = event.endCoordinates?.screenY;
      const derived =
        height > 0
          ? height
          : screenY != null
            ? Math.max(0, Dimensions.get('window').height - screenY)
            : 0;
      setKbHeight(derived);
    };
    const show = Keyboard.addListener('keyboardDidShow', applyMetrics);
    const willShow = Keyboard.addListener('keyboardWillShow', applyMetrics);
    const hide = Keyboard.addListener('keyboardDidHide', () => setKbHeight(0));
    const willHide = Keyboard.addListener('keyboardWillHide', () => setKbHeight(0));
    return () => {
      show.remove();
      willShow.remove();
      hide.remove();
      willHide.remove();
    };
  }, []);

  // Load saved conversations once so the sheet has history on first open.
  useEffect(() => {
    let cancelled = false;
    loadChatSessions().then((sessions) => {
      if (!cancelled) setRecentSessions(sessions);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Restore the last picked model once, so the header chip survives restarts.
  useEffect(() => {
    let cancelled = false;
    loadChatModel().then((choice) => {
      if (!cancelled) setModelChoice(choice);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Mirror the open conversation into storage after every send, so Recent
  // chats survives reloads. A greeting-only log isn't worth saving.
  useEffect(() => {
    const firstUser = messages.find((message) => message.role === 'user');
    if (!firstUser) return;
    const title =
      firstUser.text.split('\n')[0].replace(/^📎\s*/, '').trim().slice(0, 44) || 'New chat';

    const timer = setTimeout(() => {
      saveChatSession({
        id: activeSessionId,
        title,
        messages,
        updatedAt: Date.now(),
      }).then((sessions) => {
        setRecentSessions(sessions);
      });
    }, 1000);

    return () => clearTimeout(timer);
  }, [activeSessionId, messages]);

  // Reload keys whenever the tab regains focus (returning from API keys), so
  // the model picker reflects a key that was just added or removed.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      getAvailableApiKeys().then((keys) => {
        if (!cancelled) setApiKeys(keys);
      });
      return () => {
        cancelled = true;
      };
    }, []),
  );

  // A request belongs to the conversation that started it; switching away
  // drops the late reply instead of leaking it into the new log.
  const cancelChatRequest = () => {
    requestRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setToolStatus(null);
  };

  const resetConversation = () => {
    cancelChatRequest();
    setActiveSessionId(createChatSessionId());
    setMessages([CHAT_WELCOME]);
    setDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setNeedsKey(false);
    atBottomRef.current = true;
    setShowScrollDown(false);
  };

  const startNewChat = () => {
    haptics.light();
    resetConversation();
    setSheetVisible(false);
  };

  const openSidebarPage = (path: '/memory' | '/persona' | '/api-keys') => {
    haptics.light();
    setSheetVisible(false);
    router.push(path);
  };

  const openChatSession = (session: ChatSession) => {
    haptics.light();
    cancelChatRequest();
    setActiveSessionId(session.id);
    setMessages(session.messages);
    setDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setNeedsKey(false);
    setSheetVisible(false);
    atBottomRef.current = true;
    setShowScrollDown(false);
  };

  // A visible per-row delete action, confirmed like every other destructive
  // action in the app. Deleting the open conversation resets the composer.
  const confirmDeleteChat = async (session: ChatSession) => {
    const ok = await confirm({
      title: 'Delete chat?',
      message: `“${session.title}” will be removed from Recent chats.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    haptics.light();
    const sessions = await deleteChatSession(session.id);
    setRecentSessions(sessions);
    if (session.id === activeSessionId) resetConversation();
  };

  const chooseModel = (choice: ChatModelId) => {
    setModelChoice(choice);
    saveChatModel(choice);
  };

  // Chat playback: resolve the AI's link, then hand the queue to the player.
  // Errors bubble back to chat-ai as a tool result, so the model can explain.
  const playMusicFromChat = async (url: string): Promise<ChatMusicResult> => {
    const resolved = await resolveMusicLink(url);
    if (resolved.kind === 'track') {
      const { track } = resolved;
      player.playTrack(track);
      toast('Playing now');
      return {
        kind: 'track',
        title: track.title,
        artist: track.artist,
        source: track.source,
      };
    }
    const { playlist } = resolved;
    if (playlist.tracks.length === 0) {
      throw new Error('That playlist has no playable songs.');
    }
    player.playFromList(playlist.tracks, 0);
    toast('Playlist loaded');
    return {
      kind: 'playlist',
      title: playlist.title,
      source: playlist.source,
      count: playlist.tracks.length,
      firstTitle: playlist.tracks[0]?.title ?? '',
    };
  };

  // Live player state for the chat tool. getState() reads refs, so this tab
  // does not subscribe to the once-per-second transport context.
  const getMusicStateFromPlayer = useCallback(
    (options?: { offset?: number; limit?: number }): ChatMusicState => {
      const snapshot = player.getState();
      const offset = Math.max(0, Math.floor(options?.offset ?? 0));
      const limit = Math.min(200, Math.max(1, Math.floor(options?.limit ?? 120)));
      return {
        current: snapshot.current ? toChatTrack(snapshot.current) : null,
        isPlaying: snapshot.isPlaying,
        phase: snapshot.phase,
        position: snapshot.position,
        duration: snapshot.duration,
        queue: snapshot.queue.slice(offset, offset + limit).map(toChatTrack),
        queueTotal: snapshot.queue.length,
        queueOffset: offset,
        currentIndex: snapshot.currentIndex,
        shuffle: snapshot.shuffle,
        repeat: snapshot.repeat,
      };
    },
    [player],
  );

  // Catalog search keeps the model inside the app's playable universe instead
  // of asking it to scrape a search engine and hope for a direct link.
  const searchMusicFromChat = useCallback(
    async (query: string, limit: number): Promise<ChatMusicSearchResult[]> => {
      const outcome = await runSearch(query, 'combine');
      return outcome.tracks
        .map((track) => ({
          title: track.title,
          artist: track.artist,
          source: track.source,
          duration: track.duration,
          playCount: track.playCount,
          url:
            track.permaUrl ||
            (track.source === 'youtube' && track.videoId
              ? `https://www.youtube.com/watch?v=${track.videoId}`
              : ''),
        }))
        .filter((track) => track.url.length > 0)
        .slice(0, limit);
    },
    [],
  );

  // YouTube-only fallback: compact watch links without snippets or page text.
  const searchYouTubeFromChat = useCallback(
    async (query: string, limit: number): Promise<ChatMusicSearchResult[]> => {
      const tracks = await searchYouTube(query, limit);
      return tracks
        .flatMap((track) => {
          if (track.source !== 'youtube') return [];
          const url = `https://www.youtube.com/watch?v=${track.videoId}`;
          return [
            {
              title: track.title,
              artist: track.artist,
              source: 'youtube' as const,
              duration: track.duration,
              playCount: track.playCount,
              url,
            },
          ];
        })
        .slice(0, limit);
    },
    [],
  );

  // The transport verbs are deliberately idempotent: the model may be one
  // state tick behind, and a stale pause must never toggle playback back on.
  const controlPlaybackFromChat = useCallback(
    (action: ChatPlaybackAction): ChatPlaybackResult => {
      const snapshot = player.getState();
      const result = (ok: boolean, detail: string): ChatPlaybackResult => ({
        action: action.action,
        ok,
        detail,
      });

      switch (action.action) {
        case 'pause':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          if (!snapshot.isPlaying) return result(true, 'Playback is already paused.');
          player.pause();
          return result(true, 'Playback paused.');
        case 'resume':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          if (snapshot.isPlaying) return result(true, 'Playback is already running.');
          player.resume();
          return result(true, `Resumed “${snapshot.current.title}”.`);
        case 'next':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          player.next();
          return result(true, 'Skipped to the next track.');
        case 'previous':
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          player.previous();
          return result(true, 'Went back to the previous track.');
        case 'seek': {
          if (!snapshot.current) return result(false, 'Nothing is loaded.');
          const seconds = Math.min(
            Math.max(0, action.seconds ?? 0),
            snapshot.duration || Number.MAX_SAFE_INTEGER,
          );
          player.seek(seconds);
          return result(true, `Seeked to ${Math.round(seconds)} seconds.`);
        }
        case 'volume': {
          const level = Math.min(1, Math.max(0, action.level ?? 0));
          player.setVolume(level);
          return result(true, `Volume set to ${Math.round(level * 100)}%.`);
        }
        case 'remove': {
          const query = normalizeText(action.title ?? '');
          if (!query) return result(false, 'No song title was provided.');
          const upcoming = snapshot.queue.slice(snapshot.currentIndex + 1);
          const target =
            upcoming.find((track) => normalizeText(track.title) === query) ??
            upcoming.find((track) => normalizeText(track.title).includes(query));
          if (!target) return result(false, `No upcoming song matches “${action.title}”.`);
          player.removeFromQueue(target);
          return result(true, `Removed “${target.title}” from the queue.`);
        }
        case 'clear_queue':
          player.clearQueue();
          return result(true, 'Cleared the upcoming queue.');
      }
    },
    [player],
  );

  // Queue without stopping the current song. If the player is idle, start the
  // first track so "keep this" never leaves a silent queue.
  const queueMusicFromChat = async (
    url: string,
    position: 'next' | 'end',
  ): Promise<ChatQueueResult> => {
    const resolved = await resolveMusicLink(url);
    const snapshot = player.getState();
    const idle = snapshot.current === null && snapshot.queue.length === 0;

    if (resolved.kind === 'track') {
      const { track } = resolved;
      if (idle) {
        player.playTrack(track);
        toast('Playing now');
        return {
          kind: 'track',
          title: track.title,
          artist: track.artist,
          source: track.source,
          added: 1,
          skipped: 0,
          started: true,
          position,
        };
      }
      const added = player.queueTracks([track], position);
      if (!added) throw new Error(`“${track.title}” is already in the queue.`);
      toast(position === 'next' ? 'Playing next' : 'Added to queue');
      return {
        kind: 'track',
        title: track.title,
        artist: track.artist,
        source: track.source,
        added: 1,
        skipped: 0,
        started: false,
        position,
      };
    }

    const { playlist } = resolved;
    if (playlist.tracks.length === 0) {
      throw new Error('That playlist has no playable songs.');
    }
    if (idle) {
      player.playFromList(playlist.tracks, 0);
      toast('Playlist loaded');
      return {
        kind: 'playlist',
        title: playlist.title,
        source: playlist.source,
        added: playlist.tracks.length,
        skipped: 0,
        started: true,
        position,
        firstTitle: playlist.tracks[0]?.title ?? '',
      };
    }

    const before = new Set(snapshot.queue.map((track) => track.id));
    const added = player.queueTracks(playlist.tracks, position);
    const skipped = playlist.tracks.length - added;
    if (added === 0) {
      throw new Error('Every song in that playlist is already in the queue.');
    }
    const firstTitle =
      playlist.tracks.find((track) => !before.has(track.id))?.title ??
      playlist.tracks[0]?.title ??
      '';
    toast(position === 'next' ? 'Playing next' : 'Added to queue');
    return {
      kind: 'playlist',
      title: playlist.title,
      source: playlist.source,
      added,
      skipped,
      started: false,
      position,
      firstTitle,
    };
  };

  // Chat runs on the saved provider keys: Gemini Auto walks 3.5 → 3.1
  // Flash-Lite, and the header picker can pin NVIDIA's text-only model instead.
  // Failures land as a bot line so the log never hangs on a dead request.
  const sendChat = async () => {
    if (busy) return;
    atBottomRef.current = true;
    setShowScrollDown(false);
    const text = draft.trim();
    const picked = pendingAttachments;
    if (!text && picked.length === 0) return;
    haptics.light();

    let prepared: ChatAttachment[] = [];
    if (picked.length > 0) {
      try {
        prepared = await Promise.all(picked.map(prepareChatAttachment));
      } catch (error) {
        toast(
          error instanceof Error ? error.message : 'That file could not be read.',
          'error',
        );
        return;
      }
    }

    const attachmentMessages: ChatMessage[] = picked.map((file) => ({
      role: 'user',
      text: `📎 ${file.name}${formatFileSize(file.size)}`,
    }));
    const outgoing: ChatMessage[] = [
      ...attachmentMessages,
      ...(text ? [{ role: 'user' as const, text }] : []),
    ];
    const nextMessages = [...messages, ...outgoing];
    setMessages(nextMessages);
    setDraft('');
    setPendingAttachments([]);
    setNeedsKey(false);

    const requestToken = ++requestRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      const keys = await getAllApiKeys();
      // The canned welcome is a UI greeting, not something the model said —
      // drop it so the request history starts with the user's own words.
      const firstUser = nextMessages.findIndex((message) => message.role === 'user');
      const history = firstUser > 0 ? nextMessages.slice(firstUser) : nextMessages;
      // Keep the newest turns inside the 2,000-token prompt budget.
      const turns = trimChatHistory(history).map((message) => ({
        role: message.role === 'user' ? ('user' as const) : ('assistant' as const),
        content: message.text,
      }));
      const reply = await requestChatReply(turns, keys, prepared, {
        model: modelChoice,
        playMusic: playMusicFromChat,
        searchMusic: searchMusicFromChat,
        searchYouTube: searchYouTubeFromChat,
        getMusicState: getMusicStateFromPlayer,
        getCurrentTrack: () => player.getState().current,
        queueMusic: queueMusicFromChat,
        controlPlayback: controlPlaybackFromChat,
        attachments: prepared,
        signal: controller.signal,
        onToolStatus: (status) => {
          if (requestRef.current === requestToken) setToolStatus(status);
        },
        onKeySwitch: ({ provider, from, to, reason }) => {
          if (requestRef.current === requestToken) {
            const name = PROVIDERS.find((item) => item.id === provider)?.name ?? provider;
            toast(`${name} key ${from}: ${reason} — trying key ${to}`, 'warning');
          }
        },
      });
      if (requestRef.current !== requestToken) return;
      setMessages((previous) => [...previous, { role: 'bot', text: reply.text }]);
      AccessibilityInfo.announceForAccessibility(`Assistant: ${reply.text.slice(0, 300)}`);
      setLastModel(reply.model);
    } catch (error) {
      if (requestRef.current !== requestToken) return;
      if (error instanceof NoApiKeysError) setNeedsKey(true);
      const message =
        error instanceof NoApiKeysError
          ? modelChoice === NVIDIA_MODEL_ID
            ? 'I need an NVIDIA API key first. Add one below, or switch to Gemini Auto.'
            : 'I need a Gemini API key first. Add one below, then ask me again.'
          : `⚠️ ${error instanceof Error ? error.message : 'Something went wrong. Try again.'}`;
      setMessages((previous) => [...previous, { role: 'bot', text: message }]);
      AccessibilityInfo.announceForAccessibility(message);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (requestRef.current === requestToken) {
        setBusy(false);
        setToolStatus(null);
      }
    }
  };

  // Upload tray: picked files are held in the composer so they can be reviewed
  // and removed before Send — nothing reaches the log on pick alone.
  const handleChatUpload = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: true,
        type: ['image/*', 'application/pdf', 'text/*', 'application/json'],
      });
      if (result.canceled) return;
      const room = MAX_UPLOAD_FILES - pendingAttachments.length;
      if (room <= 0) {
        toast(`Up to ${MAX_UPLOAD_FILES} files at a time`);
        return;
      }
      const picked = result.assets.slice(0, room);
      if (result.assets.length > room) {
        toast(`Up to ${MAX_UPLOAD_FILES} files at a time`);
      }
      if (picked.length === 0) return;
      haptics.light();
      setPendingAttachments((previous) => [...previous, ...picked]);
    } catch {
      toast('The file picker could not be opened.', 'error');
    }
  };

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((previous) => previous.filter((_, i) => i !== index));
  };

  // A send tap while busy or empty was a silent no-op; gate it visually and
  // hand the state to the screen reader too.
  const canSend = !busy && (draft.trim().length > 0 || pendingAttachments.length > 0);
  const keyboardLift =
    kbHeight > 0
      ? Math.max(0, kbHeight - (layout.tabBar + insets.bottom))
      : 0;

  return (
    <>
      <TabScreen
        showMiniPlayer={false}
        header={
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <PressableScale
                onPress={() => {
                  Keyboard.dismiss();
                  haptics.light();
                  setSheetVisible(true);
                }}
                hitSlop={10}
                style={styles.headerButton}
                accessibilityRole="button"
                accessibilityLabel="Open assistant menu">
                <SymbolView
                  name={{ ios: 'line.3.horizontal', android: 'menu', web: 'menu' }}
                  size={22}
                  tintColor={colors.text}
                />
              </PressableScale>
              <Text numberOfLines={1} style={styles.title} accessibilityRole="header">
                Chat
              </Text>
            </View>
            <ModelPicker
              value={modelChoice}
              lastModel={lastModel}
              keys={apiKeys}
              hasAttachments={pendingAttachments.length > 0}
              onChange={chooseModel}
            />
          </View>
        }>
        <View style={[styles.chatWrap, keyboardLift > 0 && { paddingBottom: keyboardLift }]}>
          <View style={styles.chatLogWrap}>
            <ScrollView
              ref={logRef}
              style={styles.chatLog}
              contentContainerStyle={styles.chatLogContent}
              onContentSizeChange={() => {
                if (atBottomRef.current) logRef.current?.scrollToEnd({ animated: true });
              }}
              onScroll={handleChatScroll}
              scrollEventThrottle={16}
              keyboardShouldPersistTaps="handled">
              {messages.map((message, index) => (
                <View
                  key={index}
                  style={[styles.msgRow, message.role === 'user' && styles.msgRowUser]}>
                  <View style={[styles.msgBubble, message.role === 'user' && styles.msgBubbleUser]}>
                    {message.role === 'user' ? (
                      <Text selectable style={[styles.msgText, styles.msgTextUser]}>
                        {message.text}
                      </Text>
                    ) : (
                      <MarkdownText text={message.text} />
                    )}
                  </View>
                </View>
              ))}
              {busy && (
                <View style={[styles.msgRow, styles.thinkingRow]}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text numberOfLines={2} style={styles.thinkingText}>
                    {toolStatus ? toolStatusText(toolStatus) : 'Assistant is thinking…'}
                  </Text>
                  <PressableScale
                    onPress={cancelChatRequest}
                    haptic={false}
                    hitSlop={8}
                    style={styles.thinkingStop}
                    accessibilityRole="button"
                    accessibilityLabel="Stop generating">
                    <Text style={styles.thinkingStopText}>Stop</Text>
                  </PressableScale>
                </View>
              )}
            </ScrollView>
            {showScrollDown && (
              <Animated.View
                style={styles.chatScrollDownDock}
                entering={FadeInDown.duration(motion.entrance)}
                exiting={FadeOut.duration(motion.move)}
                pointerEvents="box-none">
                <PressableScale
                  onPress={scrollChatToEnd}
                  hitSlop={10}
                  style={styles.chatScrollDownButton}
                  accessibilityRole="button"
                  accessibilityLabel="Scroll to latest message">
                  <SymbolView
                    name={{
                      ios: 'arrow.down.circle.fill',
                      android: 'keyboard_arrow_down',
                      web: 'keyboard_arrow_down',
                    }}
                    size={16}
                    tintColor={colors.accentInk}
                  />
                </PressableScale>
              </Animated.View>
            )}
          </View>
          <NowPlayingBubble inline />
          {pendingAttachments.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.attachmentRow}
              contentContainerStyle={styles.attachmentRowContent}>
              {pendingAttachments.map((file, index) => {
                const isImage = file.mimeType?.startsWith('image/');
                return (
                  <View key={`${file.uri}-${index}`} style={styles.attachmentChip}>
                    {isImage ? (
                      <Image
                        source={{ uri: file.uri }}
                        style={styles.attachmentThumb}
                        contentFit="cover"
                      />
                    ) : (
                      <View style={styles.attachmentFileBody}>
                        <SymbolView
                          name={{ ios: 'doc.fill', android: 'description', web: 'description' }}
                          size={16}
                          tintColor={colors.textSecondary}
                        />
                        <Text numberOfLines={2} style={styles.attachmentName}>
                          {file.name}
                        </Text>
                      </View>
                    )}
                    <PressableScale
                      onPress={() => removePendingAttachment(index)}
                      haptic={false}
                      hitSlop={6}
                      style={styles.attachmentRemove}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${file.name}`}>
                      <SymbolView
                        name={{ ios: 'xmark', android: 'close', web: 'close' }}
                        size={10}
                        tintColor={colors.text}
                      />
                    </PressableScale>
                  </View>
                );
              })}
            </ScrollView>
          )}
          {needsKey && (
            <PressableScale
              onPress={() => router.push('/api-keys')}
              style={styles.addKey}
              accessibilityRole="button"
              accessibilityLabel="Add an API key">
              <SymbolView
                name={{ ios: 'key.fill', android: 'key', web: 'key' }}
                size={16}
                tintColor={colors.accent}
              />
              <Text style={styles.addKeyLabel}>Add an API key</Text>
              <SymbolView
                name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                size={14}
                tintColor={colors.textSecondary}
              />
            </PressableScale>
          )}
          <View style={styles.composer}>
            <View style={styles.composerField}>
              <PressableScale
                onPress={handleChatUpload}
                haptic={false}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Upload a file">
                <SymbolView
                  name={{ ios: 'square.and.arrow.up', android: 'upload', web: 'upload' }}
                  size={18}
                  tintColor={colors.textSecondary}
                />
              </PressableScale>
              <TextInput
                style={[styles.chatInput, styles.input]}
                value={draft}
                onChangeText={setDraft}
                placeholder="Ask anything, paste links…"
                placeholderTextColor={colors.textSecondary}
                accessibilityLabel="Chat message"
                autoCorrect={false}
                autoCapitalize="none"
                spellCheck={false}
                multiline
              />
            </View>
            <PressableScale
              onPress={sendChat}
              haptic={false}
              hitSlop={8}
              disabled={!canSend}
              style={[styles.composerSend, !canSend && styles.composerSendBusy]}
              accessibilityRole="button"
              accessibilityLabel="Send message"
              accessibilityState={{ disabled: !canSend }}>
              <SymbolView
                name={{ ios: 'arrow.up.circle.fill', android: 'send', web: 'send' }}
                size={26}
                tintColor={colors.accentInk}
              />
            </PressableScale>
          </View>
        </View>
      </TabScreen>

      <AnimatedSheet
        visible={sheetVisible}
        onClose={() => setSheetVisible(false)}
        maxHeight="82%">
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle} accessibilityRole="header">
            Assistant
          </Text>
          <Text style={styles.sheetCaption}>
            {recentSessions.length} {recentSessions.length === 1 ? 'recent chat' : 'recent chats'}
          </Text>
        </View>

        <View style={styles.sheetActions}>
          <SheetAction
            label="New chat"
            icon={{ ios: 'square.and.pencil', android: 'add_comment', web: 'add_comment' }}
            onPress={startNewChat}
          />
          <SheetAction
            label="Memory"
            icon={{ ios: 'brain', android: 'psychology', web: 'psychology' }}
            onPress={() => openSidebarPage('/memory')}
          />
          <SheetAction
            label="Persona"
            icon={{ ios: 'person.crop.circle', android: 'person', web: 'person' }}
            onPress={() => openSidebarPage('/persona')}
          />
          <SheetAction
            label="API keys"
            icon={{ ios: 'key.fill', android: 'key', web: 'key' }}
            onPress={() => openSidebarPage('/api-keys')}
          />
        </View>

        <View style={styles.sheetDivider} />

        <Text style={styles.sheetSection}>Recent chats</Text>
        {recentSessions.length === 0 ? (
          <Text style={styles.sheetEmpty}>
            Your chats will show up here once you send a message.
          </Text>
        ) : (
          <ScrollView
            style={styles.sheetList}
            contentContainerStyle={styles.sheetListContent}
            showsVerticalScrollIndicator={false}>
            {recentSessions.map((session) => (
              <View key={session.id} style={styles.sessionRow}>
                <PressableScale
                  onPress={() => openChatSession(session)}
                  haptic={false}
                  style={[
                    styles.sessionOpen,
                    session.id === activeSessionId && styles.sessionOpenActive,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Open chat: ${session.title}`}>
                  <View style={styles.sessionIcon}>
                    <SymbolView
                      name={{ ios: 'bubble.left.fill', android: 'chat_bubble', web: 'chat_bubble' }}
                      size={16}
                      tintColor={colors.accent}
                    />
                  </View>
                  <Text numberOfLines={1} style={styles.sessionTitle}>
                    {session.title}
                  </Text>
                </PressableScale>
                <PressableScale
                  onPress={() => void confirmDeleteChat(session)}
                  haptic={false}
                  hitSlop={8}
                  style={styles.sessionDelete}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete chat: ${session.title}`}>
                  <SymbolView
                    name={{ ios: 'trash', android: 'delete', web: 'delete' }}
                    size={16}
                    tintColor={colors.danger}
                  />
                </PressableScale>
              </View>
            ))}
          </ScrollView>
        )}
      </AnimatedSheet>
    </>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  headerButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  title: {
    ...type.display,
    color: colors.text,
  },
  chatWrap: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  chatLog: {
    flex: 1,
  },
  chatLogContent: {
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.lg,
  },
  chatLogWrap: {
    flex: 1,
    position: 'relative',
  },
  chatScrollDownDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.sm,
    alignItems: 'center',
  },
  chatScrollDownButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.bubble,
  },
  msgRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  msgRowUser: {
    justifyContent: 'flex-end',
  },
  msgBubble: {
    // Bot replies render as free text — no filled box, just the words.
    maxWidth: '100%',
  },
  msgBubbleUser: {
    maxWidth: '82%',
    backgroundColor: colors.glassWeak,
    borderRadius: 20,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  msgText: {
    ...type.bodyLg,
    color: colors.text,
  },
  msgTextUser: {
    color: colors.text,
  },
  thinkingRow: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  thinkingText: {
    ...type.bodySm,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  thinkingStop: {
    marginLeft: 'auto',
    paddingHorizontal: spacing.sm,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glass,
    backgroundColor: colors.surface,
  },
  thinkingStopText: {
    ...type.label,
    color: colors.text,
  },
  attachmentRow: {
    flexGrow: 0,
    marginBottom: spacing.xs,
  },
  attachmentRowContent: {
    gap: spacing.xs,
    paddingTop: 6,
    paddingRight: 6,
  },
  attachmentChip: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  attachmentThumb: {
    width: '100%',
    height: '100%',
    borderRadius: radius.md,
  },
  attachmentFileBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  attachmentName: {
    ...type.micro,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  attachmentRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addKey: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.accentFaint,
    borderWidth: 1,
    borderColor: colors.accentLine,
  },
  addKeyLabel: {
    ...type.bodyMedium,
    color: colors.accent,
    flex: 1,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  composerField: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  input: {
    flex: 1,
    color: colors.text,
    // 16 also keeps iOS from zooming the field on focus.
    fontSize: 16,
    fontFamily: fonts.body,
    padding: 0,
  },
  chatInput: {
    // Grows with the draft up to four lines, then scrolls inside the field.
    lineHeight: CHAT_INPUT_LINE_HEIGHT,
    paddingTop: 10,
    paddingBottom: 10,
    maxHeight: CHAT_INPUT_MAX_HEIGHT,
    textAlignVertical: 'center',
  },
  composerSend: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  composerSendBusy: {
    opacity: 0.45,
  },
  sheetHead: {
    gap: 2,
  },
  sheetTitle: {
    ...type.title,
    color: colors.text,
  },
  sheetCaption: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  sheetActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  sheetAction: {
    flexGrow: 1,
    flexBasis: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  sheetActionIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentFaint,
  },
  sheetActionLabel: {
    ...type.bodyMedium,
    color: colors.text,
    flexShrink: 1,
  },
  sheetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.hairlineSoft,
  },
  sheetSection: {
    ...type.label,
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  sheetEmpty: {
    ...type.bodySm,
    color: colors.textSecondary,
    paddingVertical: spacing.sm,
  },
  sheetList: {
    flexGrow: 0,
    maxHeight: 300,
  },
  sheetListContent: {
    gap: 2,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  sessionOpen: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  sessionOpenActive: {
    backgroundColor: colors.accentFaint,
  },
  sessionIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentFaint,
  },
  sessionTitle: {
    ...type.bodyMedium,
    color: colors.text,
    flex: 1,
  },
  sessionDelete: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
});
