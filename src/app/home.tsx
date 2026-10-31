import * as DocumentPicker from 'expo-document-picker';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  BackHandler,
  Dimensions,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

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
import { getAllTrendingSongs } from '@/api/jiosaavn';
import { resolveMusicLink } from '@/api/music-link';
import type { Track } from '@/api/types';
import { searchYouTube } from '@/api/youtube';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { HomeTab } from '@/components/home/home-tab';
import { SleepTimerSheet } from '@/components/home/sleep-timer-sheet';
import { SkeletonRows } from '@/components/home/skeleton-shelf';
import { LibraryTab } from '@/components/library/library-tab';
import { MarkdownText } from '@/components/markdown-text';
import { ModelPicker } from '@/components/model-picker';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { TrackRow } from '@/components/track-row';
import { useToast } from '@/components/toast';
import { colors, fonts, motion, radius, spacing, type } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { runSearch, useTrackSearch, type SearchSource } from '@/hooks/use-track-search';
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
import {
  languageLabel,
  loadPreferences,
  onLanguageChange,
  type Preferences,
} from '@/state/preferences';
import { useSavedPlaylists } from '@/state/playlists';
import { usePlayStats } from '@/state/play-stats';
import { usePlayerActions, usePlayerPrefs } from '@/state/player';
import { resetAppData } from '@/state/reset';
import { haptics } from '@/utils/haptics';
import { normalizeText } from '@/utils/track-text';
import { useArtworkReporter } from '@/utils/visible-artwork';

type TabKey = 'home' | 'search' | 'chat' | 'library';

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

/** The empty-conversation greeting; also restored by the drawer's New chat. */
const CHAT_WELCOME: ChatMessage = {
  role: 'bot',
  text: 'Hi! I can search JioSaavn and YouTube, play or queue songs and playlists, tell you what’s playing, and pause/resume/skip. Paste a link or ask for a song.',
};

/**
 * Home's ambient light, layered behind every zone: a violet wash that fades
 * into the flat background by mid-screen, plus a faint cyan glow behind the
 * greeting. Same recipe as the player's backdrop, dialed down.
 */
const AMBIENT_TOP: [string, string] = [colors.ambientVioletSoft, 'rgba(67, 56, 202, 0)'];
const AMBIENT_GLOW: [string, string] = [colors.accentFaint, 'rgba(51, 217, 232, 0)'];

type TabDef = {
  key: TabKey;
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
};

const TABS: TabDef[] = [
  { key: 'home', label: 'Home', icon: { ios: 'house.fill', android: 'home', web: 'home' } },
  { key: 'search', label: 'Search', icon: { ios: 'magnifyingglass', android: 'search', web: 'search' } },
  {
    key: 'chat',
    label: 'Chat',
    icon: { ios: 'bubble.left.and.bubble.right.fill', android: 'chat', web: 'chat' },
  },
  {
    key: 'library',
    label: 'Library',
    icon: { ios: 'music.note.list', android: 'library_music', web: 'library_music' },
  },
];

const SOURCE_OPTIONS: { key: SearchSource; label: string; hint: string }[] = [
  { key: 'combine', label: 'Combine', hint: 'Mixes JioSaavn + YouTube, alternating top hits' },
  { key: 'jiosaavn', label: 'JioSaavn', hint: 'High-quality audio, ranked by language' },
  { key: 'youtube', label: 'YouTube', hint: 'Largest catalog, ranked by views' },
];

/**
 * Greeting derived from a clock value rather than `Date.now()` read inline:
 * with `reactCompiler` on, an impure call during render can be frozen for the
 * screen's lifetime, leaving a greeting that never follows the hour. `now`
 * comes from `useNow`; it reads 0 until the first tick lands.
 */
function timeGreeting(now: number): string {
  const hour = new Date(now).getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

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
  if (status.kind === 'read') {
    return `Opening ${formatHost(status.url)}…`;
  }
  if (status.kind === 'summarize') {
    return 'Summarizing web results…';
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

export default function HomeScreen() {
  const [tab, setTab] = useState<TabKey>('home');
  const insets = useSafeAreaInsets();
  const [searchFocused, setSearchFocused] = useState(false);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [timerVisible, setTimerVisible] = useState(false);
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);
  const [trendingTerms, setTrendingTerms] = useState<string[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([CHAT_WELCOME]);
  // True while a provider request is in flight — drives the typing row and
  // blocks a second send until the reply lands.
  const [chatBusy, setChatBusy] = useState(false);
  // The tool the assistant is currently running, if any — the typing row
  // swaps "Thinking…" for a live search/read status.
  const [toolStatus, setToolStatus] = useState<ChatToolStatus | null>(null);
  const chatRequestRef = useRef(0);
  const chatAbortRef = useRef<AbortController | null>(null);
  const [activeSessionId, setActiveSessionId] = useState(createChatSessionId);
  // Persisted conversations, newest first — the drawer's Recent chats list.
  const [recentSessions, setRecentSessions] = useState<ChatSession[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  // Model selected in the chat-header picker. 'auto' walks the fallback chain;
  // the chip also names the model that produced the latest reply.
  const [modelChoice, setModelChoice] = useState<ChatModelId>('auto');
  const [lastModel, setLastModel] = useState<ChatModelId | null>(null);
  // Saved keys, loaded for the picker so a model without a key is dimmed
  // instead of failing at send time.
  const [apiKeys, setApiKeys] = useState<ProviderKeys | null>(null);
  // Picked files wait here until Send — the composer's attachment tray.
  const [pendingAttachments, setPendingAttachments] = useState<DocumentPickerAsset[]>([]);
  // ☰ drawer — empty for now; chat sessions and settings will live here.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const chatLogRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    if (!chatBusy || !toolStatus) return;
    AccessibilityInfo.announceForAccessibility(toolStatusText(toolStatus));
  }, [chatBusy, toolStatus]);

  // The app ships edge-to-edge, so the window never resizes for the IME and
  // KeyboardAvoidingView underestimates the inset here — the listener-driven
  // padding lifts the composer (and the inline player) exactly to keyboard top.
  const [chatKbHeight, setChatKbHeight] = useState(0);
  useEffect(() => {
    // Android 15+ edge-to-edge: the window height never changes for the IME,
    // so the keyboard height has to come from the event coordinates. Some
    // builds report `height: 0` while `screenY` is correct — derive the height
    // from the window bottom in that case.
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
      setChatKbHeight(derived);
    };
    const show = Keyboard.addListener('keyboardDidShow', applyMetrics);
    const willShow = Keyboard.addListener('keyboardWillShow', applyMetrics);
    const hide = Keyboard.addListener('keyboardDidHide', () => setChatKbHeight(0));
    const willHide = Keyboard.addListener('keyboardWillHide', () => setChatKbHeight(0));
    return () => {
      show.remove();
      willShow.remove();
      hide.remove();
      willHide.remove();
    };
  }, []);

  // Trending chips for the empty search state — module-cached, so this costs
  // nothing when HomeTab already warmed the feed.
  useEffect(() => {
    let cancelled = false;
    getAllTrendingSongs()
      .then((songs) => {
        if (cancelled) return;
        const terms: string[] = [];
        for (const song of songs) {
          const term = song.title && song.title.length <= 32 ? song.title : null;
          if (term && !terms.includes(term)) terms.push(term);
          if (terms.length >= 6) break;
        }
        setTrendingTerms(terms);
      })
      .catch(() => {
        // trending chips are decorative
      });
    return () => {
      cancelled = true;
    };
  }, []);
  // Load saved conversations once so the drawer has history on first open.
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
    const firstUser = chatMessages.find((message) => message.role === 'user');
    if (!firstUser) return;
    const title =
      firstUser.text.split('\n')[0].replace(/^📎\s*/, '').trim().slice(0, 44) || 'New chat';

    const timer = setTimeout(() => {
      saveChatSession({
        id: activeSessionId,
        title,
        messages: chatMessages,
        updatedAt: Date.now(),
      }).then((sessions) => {
        setRecentSessions(sessions);
      });
    }, 1000);

    return () => clearTimeout(timer);
  }, [activeSessionId, chatMessages]);

  const search = useTrackSearch();
  // Sleep state plus the playback callbacks — Home never renders progress, so
  // it stays off the once-per-second transport slice.
  const player = usePlayerActions();
  const { sleepUntil, sleepEndOfTrack } = usePlayerPrefs();
  const toast = useToast();

  // Stable identities so TrackRow's memo survives — an inline arrow here would
  // rebuild every visible row on each parent render.
  const { addToQueue: queueTrack, playNext } = player;
  const handlePlayNext = useCallback(
    (target: Track) => {
      toast(playNext(target) ? 'Playing next' : 'Already in queue');
    },
    [playNext, toast],
  );
  const handleAddToQueue = useCallback(
    (target: Track) => {
      toast(queueTrack(target) ? 'Added to queue' : 'Already in queue');
    },
    [queueTrack, toast],
  );
  const { clearStats } = usePlayStats();
  const { playlists } = useSavedPlaylists();
  const searchArt = useArtworkReporter<Track>((item) => item.artwork);
  const sleepActive = sleepUntil !== null || sleepEndOfTrack;
  const now = useNow(15_000, sleepActive);
  // Separate minute-resolution clock for the greeting — cheap, and it keeps
  // render pure (see timeGreeting).
  const clock = useNow(60_000);
  const sleepMinutes =
    sleepUntil !== null && now > 0 ? Math.ceil(Math.max(sleepUntil - now, 0) / 60000) : null;

  // Tab switches swap the whole content zone; a quick opacity dip around the
  // swap reads as a crossfade instead of a hard cut. Skipped for reduce-motion
  // and on first mount (no swap happened yet).
  const reduceMotion = useReducedMotion();
  const zoneBFade = useSharedValue(1);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (reduceMotion) return;
    zoneBFade.value = withSequence(
      withTiming(0, { duration: motion.micro }),
      withTiming(1, { duration: motion.move }),
    );
  }, [reduceMotion, tab, zoneBFade]);
  const zoneBStyle = useAnimatedStyle(() => ({ opacity: zoneBFade.value }));

  // Sidebar: slides in from the left edge over everything, with a tappable
  // scrim behind it. Empty for now — chat sessions/settings will fill it.
  const sidebarWidth = Math.min(300, Dimensions.get('window').width * 0.78);
  const sidebarProgress = useSharedValue(0);
  useEffect(() => {
    sidebarProgress.value = reduceMotion
      ? sidebarOpen
        ? 1
        : 0
      : withTiming(sidebarOpen ? 1 : 0, { duration: motion.move });
  }, [reduceMotion, sidebarOpen, sidebarProgress]);
  const sidebarPanelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (sidebarProgress.value - 1) * sidebarWidth }],
  }));
  const sidebarScrimStyle = useAnimatedStyle(() => ({ opacity: sidebarProgress.value }));

  useEffect(() => {
    if (!sidebarOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setSidebarOpen(false);
      return true;
    });
    return () => subscription.remove();
  }, [sidebarOpen]);

  const openSidebar = () => {
    Keyboard.dismiss();
    haptics.light();
    setSidebarOpen(true);
  };

  // A request belongs to the conversation that started it; switching away
  // drops the late reply instead of leaking it into the new log.
  const cancelChatRequest = () => {
    chatRequestRef.current += 1;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setChatBusy(false);
    setToolStatus(null);
  };

  // Drawer → New chat: the open conversation is already persisted by the
  // mirror effect, so this only starts a fresh session id and clears the log.
  const startNewChat = () => {
    haptics.light();
    cancelChatRequest();
    setActiveSessionId(createChatSessionId());
    setChatMessages([CHAT_WELCOME]);
    setChatDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setSidebarOpen(false);
  };

  // Drawer → sidebar pages: close the drawer, then push the placeholder route.
  const openSidebarPage = (path: '/memory' | '/persona' | '/api-keys') => {
    haptics.light();
    setSidebarOpen(false);
    router.push(path);
  };

  // Drawer → Recent chats: swap the open conversation for the tapped one.
  const openChatSession = (session: ChatSession) => {
    haptics.light();
    cancelChatRequest();
    setActiveSessionId(session.id);
    setChatMessages(session.messages);
    setChatDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setSidebarOpen(false);
  };

  // Drawer → hold a chat: confirm, then drop it from storage. Deleting the
  // open conversation also resets the composer to a fresh session.
  const confirmDeleteChat = (session: ChatSession) => {
    Alert.alert('Delete chat?', `"${session.title}" will be removed from Recent chats.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          haptics.light();
          deleteChatSession(session.id).then((sessions) => setRecentSessions(sessions));
          if (session.id === activeSessionId) {
            cancelChatRequest();
            setActiveSessionId(createChatSessionId());
            setChatMessages([CHAT_WELCOME]);
            setChatDraft('');
            setPendingAttachments([]);
            setLastModel(null);
          }
        },
      },
    ]);
  };

  const refreshPrefs = useCallback(() => {
    let cancelled = false;
    loadPreferences().then((value) => {
      if (!cancelled) setPrefs(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Settings is a *pushed* screen, so Home stays mounted behind it — a
  // load-once effect would keep the old language/name after an edit, leaving
  // the greeting, Artists shelf and Trending shelf on the previous language.
  // Reload when Home regains focus, and also on the language signal, which
  // Settings fires the instant a language card is tapped (before Save).
  useFocusEffect(refreshPrefs);
  useEffect(() => onLanguageChange(refreshPrefs), [refreshPrefs]);

  // Reload keys whenever Home regains focus (returning from API keys), so the
  // model picker reflects a key that was just added or removed.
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

  const handleSearchBack = () => {
    Keyboard.dismiss();
    setSearchFocused(false);
    search.setQuery('');
    setTab('home');
  };

  const handleSearchClear = () => {
    search.setQuery('');
  };

  // Picking a saved entry or a suggestion chip is the explicit act that runs
  // the search — it fills the box and submits it in one tap.
  const handleSearchPick = (term: string) => {
    search.submit(term);
  };

  // Chat-header picker: remember the choice so it survives restarts.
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

  // Live player state for the chat tool. getState() reads refs, so Home does
  // not subscribe to the once-per-second transport context.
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

  // YouTube-only fallback: returns compact watch links without snippets or page
  // text, keeping the model's input small when the catalog has no match.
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
  // first track so "keep this" never leaves a silent queue. queueTracks()
  // commits a whole playlist in one state update and preserves its order.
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
    if (chatBusy) return;
    const text = chatDraft.trim();
    const picked = pendingAttachments;
    if (!text && picked.length === 0) return;
    haptics.light();

    let prepared: ChatAttachment[] = [];
    if (picked.length > 0) {
      try {
        prepared = await Promise.all(picked.map(prepareChatAttachment));
      } catch (error) {
        Alert.alert(
          'Attachment failed',
          error instanceof Error ? error.message : 'That file could not be read.',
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
    const nextMessages = [...chatMessages, ...outgoing];
    setChatMessages(nextMessages);
    setChatDraft('');
    setPendingAttachments([]);

    const requestToken = ++chatRequestRef.current;
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;
    setChatBusy(true);
    try {
      const keys = await getAllApiKeys();
      // The canned welcome is a UI greeting, not something the model said —
      // drop it so the request history starts with the user's own words.
      const firstUser = nextMessages.findIndex((message) => message.role === 'user');
      const history = firstUser > 0 ? nextMessages.slice(firstUser) : nextMessages;
      // Keep the newest turns inside the 2,000-token prompt budget. The
      // character count is an approximation (about four characters per token).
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
        queueMusic: queueMusicFromChat,
        controlPlayback: controlPlaybackFromChat,
        attachments: prepared,
        signal: controller.signal,
        onToolStatus: (status) => {
          if (chatRequestRef.current === requestToken) setToolStatus(status);
        },
        onKeySwitch: ({ provider, from, to, reason }) => {
          if (chatRequestRef.current === requestToken) {
            const name = PROVIDERS.find((item) => item.id === provider)?.name ?? provider;
            toast(`${name} key ${from}: ${reason} — trying key ${to}`, 'warning');
          }
        },
      });
      if (chatRequestRef.current !== requestToken) return;
      setChatMessages((previous) => [...previous, { role: 'bot', text: reply.text }]);
      AccessibilityInfo.announceForAccessibility(`Assistant: ${reply.text.slice(0, 300)}`);
      setLastModel(reply.model);
    } catch (error) {
      if (chatRequestRef.current !== requestToken) return;
      const message =
        error instanceof NoApiKeysError
          ? modelChoice === NVIDIA_MODEL_ID
            ? 'I need an NVIDIA API key first - open ☰ → API keys, paste one, or switch to Gemini Auto.'
            : 'I need a Gemini API key first - open ☰ → API keys, paste one, then ask me again.'
          : `⚠️ ${error instanceof Error ? error.message : 'Something went wrong. Try again.'}`;
      setChatMessages((previous) => [...previous, { role: 'bot', text: message }]);
      AccessibilityInfo.announceForAccessibility(message);
    } finally {
      if (chatAbortRef.current === controller) chatAbortRef.current = null;
      if (chatRequestRef.current === requestToken) {
        setChatBusy(false);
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
      Alert.alert('Upload failed', 'The system file picker could not be opened.');
    }
  };

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((previous) => previous.filter((_, i) => i !== index));
  };

  const handleResetApp = () => {
    Alert.alert(
      'Reset app?',
      'This erases your name, language, search history, play history and favorites. You will go through setup again.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            resetAppData().then(() => {
              search.clearHistory();
              player.clearHistory();
              clearStats();
              router.replace('/');
            });
          },
        },
      ],
    );
  };

  const renderZoneA = () => {
    if (tab === 'search') {
      return (
        <Animated.View style={styles.searchBlock} entering={FadeInDown.duration(motion.entrance)}>
          <View style={[styles.searchField, searchFocused && styles.searchFieldFocused]}>
            <PressableScale
              onPress={handleSearchBack}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close search">
              <SymbolView
                name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
                size={18}
                tintColor={colors.textSecondary}
              />
            </PressableScale>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={16}
              tintColor={colors.textSecondary}
            />
            <TextInput
              style={styles.searchInput}
              value={search.query}
              onChangeText={search.setQuery}
              placeholder="Search songs, albums..."
              placeholderTextColor={colors.textSecondary}
              accessibilityLabel="Search songs and albums"
              returnKeyType="search"
              onSubmitEditing={() => search.submit()}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
            />
            {search.hasPending && (
              <PressableScale
                onPress={() => search.submit()}
                hitSlop={10}
                style={styles.searchGo}
                accessibilityRole="button"
                accessibilityLabel={`Search for ${search.query.trim()}`}>
                <SymbolView
                  name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                  size={15}
                  tintColor={colors.accentInk}
                />
              </PressableScale>
            )}
            {search.query.length > 0 && (
              <PressableScale
                onPress={handleSearchClear}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Clear search text">
                <SymbolView
                  name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                  size={18}
                  tintColor={colors.textSecondary}
                />
              </PressableScale>
            )}
          </View>
          <View style={styles.sourceRow} accessibilityRole="tablist">
            {SOURCE_OPTIONS.map((option) => {
              const active = search.source === option.key;
              return (
                <PressableScale
                  key={option.key}
                  onPress={() => search.setSource(option.key)}
                  hitSlop={10}
                  style={[styles.sourcePill, active && styles.sourcePillActive]}
                  accessibilityRole="tab"
                  accessibilityLabel={`Search ${option.label}. ${option.hint}`}
                  accessibilityHint={option.hint}
                  accessibilityState={{ selected: active }}>
                  <Text style={[styles.sourcePillLabel, active && styles.sourcePillLabelActive]}>
                    {option.label}
                  </Text>
                </PressableScale>
              );
            })}
          </View>
          <Text style={styles.sourceHint}>
            {SOURCE_OPTIONS.find((o) => o.key === search.source)?.hint}
          </Text>
        </Animated.View>
      );
    }

    if (tab === 'chat') {
      return (
        <View style={styles.zoneARow}>
          <View style={styles.chatHeaderLeft}>
            <PressableScale
              onPress={openSidebar}
              hitSlop={10}
              style={styles.headerButton}
              accessibilityRole="button"
              accessibilityLabel="Open menu">
              <SymbolView
                name={{ ios: 'line.3.horizontal', android: 'menu', web: 'menu' }}
                size={22}
                tintColor={colors.text}
              />
            </PressableScale>
            <View style={styles.chatHeaderTitleBlock}>
              <Text numberOfLines={1} style={styles.zoneTitle}>
                Chat
              </Text>
            </View>
          </View>
          <ModelPicker
            value={modelChoice}
            lastModel={lastModel}
            keys={apiKeys}
            hasAttachments={pendingAttachments.length > 0}
            onChange={chooseModel}
          />
        </View>
      );
    }

    if (tab === 'library') {
      return (
        <View style={styles.zoneARow}>
          <Text style={styles.zoneTitle}>Your Library</Text>
          <Text style={styles.libraryCount}>
            {playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'}
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.zoneARow}>
        <View style={styles.greetingWrap}>
          <Text style={styles.greeting}>
            {timeGreeting(clock)}
            {prefs?.name ? `, ${prefs.name}` : ''}
          </Text>
          <Text style={styles.tagline}>
            {prefs ? `${languageLabel(prefs.language)} · ` : ''}Your songs. Your vibe.
          </Text>
        </View>
        <View style={styles.headerActions}>
          <PressableScale
            onPress={() => router.push('/charts')}
            hitSlop={10}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Open top charts">
            <SymbolView
              name={{ ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' }}
              size={20}
              tintColor={colors.textSecondary}
            />
          </PressableScale>
          <PressableScale
            onPress={() => setTimerVisible(true)}
            hitSlop={10}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel={
              sleepActive
                ? sleepEndOfTrack
                  ? 'Sleep timer active, stops at end of track'
                  : sleepMinutes !== null
                    ? `Sleep timer active, ${sleepMinutes} minutes left`
                    : 'Sleep timer active'
                : 'Set sleep timer'
            }>
            <SymbolView
              name={{ ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' }}
              size={20}
              tintColor={sleepActive ? colors.accent : colors.textSecondary}
            />
          </PressableScale>
          <PressableScale
            onPress={() => router.push('/settings')}
            hitSlop={10}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Open settings">
            <SymbolView
              name={{ ios: 'gearshape.fill', android: 'settings', web: 'settings' }}
              size={20}
              tintColor={colors.textSecondary}
            />
          </PressableScale>
        </View>
      </View>
    );
  };

  const renderSearchResults = () => {
    if (search.status === 'idle') {
      if (search.history.length === 0) {
        return (
          <View style={styles.emptyState}>
            <View style={styles.emptyIcon}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={28}
                tintColor={colors.textSecondary}
              />
            </View>
            <Text style={styles.emptyTitle}>Find your next song</Text>
            <Text style={styles.emptyBody}>
              Search for artists, albums, or tracks in any language.
            </Text>
            {trendingTerms.length > 0 && (
              <View style={styles.suggestWrap}>
                <Text style={styles.suggestLabel}>Trending now</Text>
                <View style={styles.suggestRow}>
                  {trendingTerms.map((item) => (
                    <PressableScale
                      key={item}
                      onPress={() => handleSearchPick(item)}
                      hitSlop={10}
                      style={styles.suggestChip}
                      accessibilityRole="button"
                      accessibilityLabel={`Search ${item}`}>
                      <Text numberOfLines={1} style={styles.suggestText}>
                        {item}
                      </Text>
                    </PressableScale>
                  ))}
                </View>
              </View>
            )}
          </View>
        );
      }
      return (
        <View style={styles.historyWrap}>
          <View style={styles.historyHeader}>
            <Text style={styles.sectionHeading}>Recent searches</Text>
            <PressableScale
              onPress={search.clearHistory}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Clear search history">
              <Text style={styles.clearLabel}>Clear</Text>
            </PressableScale>
          </View>
          <FlatList
            data={search.history}
            keyExtractor={(item) => item}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.resultsScroll}
            renderItem={({ item }) => (
              // No `entering` on virtualized rows (see search results note).
              <View style={styles.historyRow}>
                <PressableScale
                  onPress={() => handleSearchPick(item)}
                  onLongPress={() => search.removeHistory(item)}
                  style={styles.historyMain}
                  accessibilityRole="button"
                  accessibilityLabel={`Search ${item}`}
                  accessibilityHint="Long press to remove from history">
                  <SymbolView
                    name={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
                    size={18}
                    tintColor={colors.textSecondary}
                  />
                  <Text numberOfLines={1} style={styles.historyText}>
                    {item}
                  </Text>
                </PressableScale>
                <PressableScale
                  onPress={() => search.removeHistory(item)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item} from history`}>
                  <SymbolView
                    name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                    size={18}
                    tintColor={colors.textSecondary}
                  />
                </PressableScale>
              </View>
            )}
          />
        </View>
      );
    }

    if (search.status === 'error') {
      return (
        <View style={styles.emptyState}>
          <View style={styles.emptyIcon}>
            <SymbolView
              name={{
                ios: 'wifi.exclamationmark',
                android: 'signal_wifi_statusbar_connected_no_internet_4',
                web: 'cloud_off',
              }}
              size={28}
              tintColor={colors.textSecondary}
            />
          </View>
          <Text style={styles.emptyTitle}>Search failed</Text>
          <Text style={styles.emptyBody}>{search.error ?? 'Something went wrong.'}</Text>
          <PressableScale
            onPress={search.retry}
            style={styles.retryButton}
            accessibilityRole="button"
            accessibilityLabel="Retry search">
            <Text style={styles.retryLabel}>Try again</Text>
          </PressableScale>
        </View>
      );
    }

    if (search.tracks.length === 0) {
      // Nothing to show for the submitted query: shimmering skeleton rows
      // while it's in flight, the empty state once it lands with zero rows.
      if (search.status === 'loading') {
        return (
          <View style={styles.resultsWrap}>
            <SkeletonRows count={6} />
          </View>
        );
      }
      const suggestions = search.history
        .filter((item) => item.toLowerCase() !== search.query.trim().toLowerCase())
        .slice(0, 3);
      return (
        <View style={styles.emptyState}>
          <View style={styles.emptyIcon}>
            <SymbolView
              name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              size={28}
              tintColor={colors.textSecondary}
            />
          </View>
          <Text style={styles.emptyTitle}>No results</Text>
          <Text style={styles.emptyBody}>
            Nothing found for “{search.query.trim()}”. Try another spelling.
          </Text>
          {suggestions.length > 0 && (
            <View style={styles.suggestWrap}>
              <Text style={styles.suggestLabel}>Try a recent search</Text>
              <View style={styles.suggestRow}>
                {suggestions.map((item) => (
                  <PressableScale
                    key={item}
                    onPress={() => handleSearchPick(item)}
                    style={styles.suggestChip}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${item}`}>
                    <Text numberOfLines={1} style={styles.suggestText}>
                      {item}
                    </Text>
                  </PressableScale>
                ))}
              </View>
            </View>
          )}
        </View>
      );
    }

    return (
      <View style={styles.resultsWrap}>
        <FlatList
          data={search.tracks}
          keyExtractor={(item) => item.id}
          renderItem={({ item }: { item: Track }) => (
            // NOTE: no `entering` animation on these rows — inside a virtualized
            // FlatList, Reanimated layout animations can leave items stuck
            // invisible. The rows just appear; the panel entrance still plays.
            <TrackRow
              track={item}
              onPress={() => {
                search.recordQuery();
                // Started on its own, so the player builds the reference list
                // behind it instead of queuing every other search hit.
                player.playTrack(item, { withRecommendations: false });
              }}
              onPlayNext={handlePlayNext}
              onAddToQueue={handleAddToQueue}
              onAddToPlaylist={setPickerTrack}
            />
          )}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.resultsScroll}
          contentContainerStyle={styles.resultsList}
          initialNumToRender={10}
          windowSize={5}
          viewabilityConfig={searchArt.viewabilityConfig}
          onViewableItemsChanged={searchArt.onViewableItemsChanged}
          onEndReached={search.loadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            search.loadingMore ? (
              <View style={styles.moreFooter}>
                <ActivityIndicator size="small" color={colors.accent} />
              </View>
            ) : search.moreError ? (
              <PressableScale
                onPress={search.loadMore}
                style={styles.moreFooter}
                accessibilityRole="button"
                accessibilityLabel="Retry loading more results">
                <Text style={styles.moreFooterText} numberOfLines={2}>
                  {search.moreError}
                </Text>
                <Text style={styles.moreFooterAction}>Tap to retry</Text>
              </PressableScale>
            ) : null
          }
        />
      </View>
    );
  };

  const renderZoneB = () => {
    if (tab === 'search') {
      const visibleSuggestions = search.suggestions.slice(0, 5);
      return (
        <View style={styles.searchBody}>
          {visibleSuggestions.length > 0 && (
            <ScrollView
              style={styles.suggestList}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              accessibilityLabel="Search suggestions">
              {visibleSuggestions.map((item, index) => (
                <Animated.View
                  key={item}
                  entering={FadeInDown.duration(motion.entrance).delay(index * motion.stagger)}>
                  <PressableScale
                    onPress={() => handleSearchPick(item)}
                    hitSlop={10}
                    style={styles.suggestItem}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${item}`}>
                    <SymbolView
                      name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                      size={15}
                      tintColor={colors.textSecondary}
                    />
                    <Text numberOfLines={1} style={styles.suggestItemText}>
                      {item}
                    </Text>
                  </PressableScale>
                </Animated.View>
              ))}
            </ScrollView>
          )}
          {renderSearchResults()}
        </View>
      );
    }

    if (tab === 'chat') {
      // Shell chat: the log fills the zone, the mini player renders INLINE
      // (self-hiding when nothing plays) right above the composer, and the
      // dock's bubble is skipped for this tab so there's only ever one player.
      // While the keyboard is up the dock itself is hidden (below), so the
      // column ends at the safe-area edge; subtracting that inset lifts the
      // composer exactly to the keyboard instead of the dock's height above it.
      const keyboardLift =
        chatKbHeight > 0 ? Math.max(0, chatKbHeight - insets.bottom) : 0;
      return (
        <View
          style={[styles.chatWrap, keyboardLift > 0 && { paddingBottom: keyboardLift }]}>
          <ScrollView
            ref={chatLogRef}
            style={styles.chatLog}
            contentContainerStyle={styles.chatLogContent}
            onContentSizeChange={() => chatLogRef.current?.scrollToEnd({ animated: true })}
            keyboardShouldPersistTaps="handled">
            {chatMessages.map((message, index) => (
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
            {chatBusy && (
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
          <NowPlayingBubble style={styles.bubbleInline} />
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
                style={[styles.searchInput, styles.chatInput]}
                value={chatDraft}
                onChangeText={setChatDraft}
                placeholder="Ask anything, paste links…"
                placeholderTextColor={colors.textSecondary}
                accessibilityLabel="Chat message"
                multiline
              />
            </View>
            <PressableScale
              onPress={sendChat}
              haptic={false}
              hitSlop={8}
              style={[styles.composerSend, chatBusy && styles.composerSendBusy]}
              accessibilityRole="button"
              accessibilityLabel="Send message"
              accessibilityState={{ disabled: chatBusy }}>
              <SymbolView
                name={{ ios: 'arrow.up.circle.fill', android: 'send', web: 'send' }}
                size={26}
                tintColor={colors.accentInk}
              />
            </PressableScale>
          </View>
        </View>
      );
    }

    if (tab === 'library') {
      return <LibraryTab onReset={handleResetApp} />;
    }

    return (
      <HomeTab language={prefs?.language ?? 'en'} />
    );
  };

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <StatusBar style="light" />
        <LinearGradient
          pointerEvents="none"
          colors={AMBIENT_TOP}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.ambientTop}
        />
        <LinearGradient
          pointerEvents="none"
          colors={AMBIENT_GLOW}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.ambientGlow}
        />
        <View style={[styles.zoneA, tab === 'search' && styles.zoneASearch]}>{renderZoneA()}</View>
        <Animated.View style={[styles.zoneB, zoneBStyle]}>{renderZoneB()}</Animated.View>
        {!(tab === 'chat' && chatKbHeight > 0) && (
          <View style={styles.zoneCDock}>
            {tab !== 'chat' && <NowPlayingBubble />}
            <View style={styles.zoneC}>
              {TABS.map((item) => {
                const isActive = tab === item.key;
                const tint = isActive ? colors.accent : colors.textSecondary;
                return (
                  <PressableScale
                    key={item.key}
                    onPress={() => setTab(item.key)}
                    hitSlop={10}
                    style={[styles.tabItem, isActive && styles.tabItemActive]}
                    accessibilityRole="tab"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected: isActive }}>
                    <SymbolView name={item.icon} size={20} tintColor={tint} />
                    <Text style={[styles.tabLabel, { color: tint }]}>{item.label}</Text>
                  </PressableScale>
                );
              })}
            </View>
          </View>
        )}
        <SleepTimerSheet visible={timerVisible} onClose={() => setTimerVisible(false)} />
        <PlaylistPickerSheet
          track={pickerTrack}
          visible={pickerTrack !== null}
          onClose={() => setPickerTrack(null)}
        />
        {/* ☰ drawer — overlays every zone; the scrim closes it on tap. The
            panel itself stays empty until chat history/settings move in. */}
        <Animated.View
          pointerEvents={sidebarOpen ? 'auto' : 'none'}
          style={[styles.sidebarScrim, sidebarScrimStyle]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSidebarOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close menu"
          />
        </Animated.View>
        <Animated.View
          pointerEvents={sidebarOpen ? 'auto' : 'none'}
          accessibilityViewIsModal={sidebarOpen}
          style={[styles.sidebarPanel, { width: sidebarWidth }, sidebarPanelStyle]}>
          {/* Options sit at the top; the hairline hugs the last one (API
              keys) and everything under it is the scrollable chat list. */}
          <View style={[styles.sidebarTop, { paddingTop: insets.top + spacing.md }]}>
            <View style={styles.sidebarOptions}>
              <PressableScale
                onPress={startNewChat}
                haptic={false}
                style={styles.sidebarChatRow}
                accessibilityRole="button"
                accessibilityLabel="Start a new chat">
                <View style={styles.sidebarChatIcon}>
                  <SymbolView
                    name={{ ios: 'square.and.pencil', android: 'add_comment', web: 'add_comment' }}
                    size={16}
                    tintColor={colors.accent}
                  />
                </View>
                <Text allowFontScaling={false} style={styles.sidebarChatTitle}>
                  New chat
                </Text>
              </PressableScale>
              {/* Sidebar pages — real content lands in later phases. */}
              <PressableScale
                onPress={() => openSidebarPage('/memory')}
                haptic={false}
                style={styles.sidebarChatRow}
                accessibilityRole="button"
                accessibilityLabel="Open memory">
                <View style={styles.sidebarChatIcon}>
                  <SymbolView
                    name={{ ios: 'brain', android: 'psychology', web: 'psychology' }}
                    size={16}
                    tintColor={colors.accent}
                  />
                </View>
                <Text allowFontScaling={false} style={styles.sidebarChatTitle}>
                  Memory
                </Text>
              </PressableScale>
              <PressableScale
                onPress={() => openSidebarPage('/persona')}
                haptic={false}
                style={styles.sidebarChatRow}
                accessibilityRole="button"
                accessibilityLabel="Open persona">
                <View style={styles.sidebarChatIcon}>
                  <SymbolView
                    name={{ ios: 'person.crop.circle', android: 'person', web: 'person' }}
                    size={16}
                    tintColor={colors.accent}
                  />
                </View>
                <Text allowFontScaling={false} style={styles.sidebarChatTitle}>
                  Persona
                </Text>
              </PressableScale>
              <PressableScale
                onPress={() => openSidebarPage('/api-keys')}
                haptic={false}
                style={styles.sidebarChatRow}
                accessibilityRole="button"
                accessibilityLabel="Open API keys">
                <View style={styles.sidebarChatIcon}>
                  <SymbolView
                    name={{ ios: 'key.fill', android: 'key', web: 'key' }}
                    size={16}
                    tintColor={colors.accent}
                  />
                </View>
                <Text allowFontScaling={false} style={styles.sidebarChatTitle}>
                  API keys
                </Text>
              </PressableScale>
            </View>
          </View>
          <View style={styles.sidebarLine} />
          <ScrollView
            style={styles.sidebarScroll}
            contentContainerStyle={styles.sidebarScrollContent}
            showsVerticalScrollIndicator={false}>
            <Text allowFontScaling={false} style={styles.sidebarSectionTitle}>
              Recent chats
            </Text>
            {recentSessions.length === 0 ? (
              <Text allowFontScaling={false} style={styles.sidebarEmpty}>
                Your chats will show up here once you send a message.
              </Text>
            ) : (
              recentSessions.map((session) => (
                <PressableScale
                  key={session.id}
                  onPress={() => openChatSession(session)}
                  onLongPress={() => confirmDeleteChat(session)}
                  delayLongPress={400}
                  haptic={false}
                  style={[
                    styles.sidebarChatRow,
                    session.id === activeSessionId && styles.sidebarChatRowActive,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Open chat: ${session.title}`}
                  accessibilityHint="Hold to delete this chat">
                  <View style={styles.sidebarChatIcon}>
                    <SymbolView
                      name={{ ios: 'bubble.left.fill', android: 'chat_bubble', web: 'chat_bubble' }}
                      size={16}
                      tintColor={colors.accent}
                    />
                  </View>
                  <Text allowFontScaling={false} numberOfLines={1} style={styles.sidebarChatTitle}>
                    {session.title}
                  </Text>
                </PressableScale>
              ))
            )}
          </ScrollView>
        </Animated.View>
      </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  ambientTop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 420,
  },
  ambientGlow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 220,
  },
  zoneA: {
    minHeight: 76,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  zoneASearch: {
    paddingVertical: 6,
  },
  zoneB: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    overflow: 'hidden',
  },
  zoneCDock: {
    paddingBottom: spacing.xs,
  },
  zoneC: {
    height: 64,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
    backgroundColor: colors.glassStrong,
  },
  zoneARow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  chatHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  chatHeaderTitleBlock: {
    justifyContent: 'center',
    flex: 1,
  },
  greetingWrap: {
    flex: 1,
    minWidth: 0,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  headerButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  libraryCount: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  zoneTitle: {
    ...type.display,
    color: colors.text,
  },
  greeting: {
    ...type.displayLg,
    color: colors.text,
  },
  tagline: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: 2,
  },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 44,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  searchFieldFocused: {
    borderColor: colors.accent,
  },
  // The tappable search button — only rendered while the box holds text that
  // hasn't been searched yet, so it never shows up as a dead control.
  searchGo: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  searchBlock: {
    gap: spacing.sm,
    width: '100%',
  },
  sourceRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  sourcePill: {
    paddingHorizontal: 14,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  sourcePillActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  sourcePillLabel: {
    color: colors.textSecondary,
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
  },
  sourcePillLabelActive: {
    color: colors.accent,
  },
  sourceHint: {
    ...type.bodySm,
    color: colors.textSecondary,
    opacity: 0.8,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    // 16 also keeps iOS from zooming the field on focus.
    fontSize: 16,
    fontFamily: fonts.body,
    padding: 0,
  },
  chatInput: {
    // Grows with the draft up to eight lines, then scrolls inside the field.
    lineHeight: CHAT_INPUT_LINE_HEIGHT,
    paddingTop: 10,
    paddingBottom: 10,
    maxHeight: CHAT_INPUT_MAX_HEIGHT,
    textAlignVertical: 'center',
  },
  sectionHeading: {
    ...type.display,
    color: colors.text,
    marginBottom: spacing.md,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: radius.pill,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  emptyTitle: {
    ...type.heading,
    color: colors.text,
    marginBottom: 6,
  },
  emptyBody: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  // ── Chat tab ────────────────────────────────────────────────────────────
  chatWrap: {
    flex: 1,
    // The screen's own space ends at the tab bar; the composer sits at this
    // bottom edge and the inline mini player floats directly on top of it.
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
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: 20,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  msgText: {
    ...type.body,
    fontSize: 16,
    lineHeight: 26,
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
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glass,
    backgroundColor: colors.surface,
  },
  thinkingStopText: {
    ...type.label,
    color: colors.text,
  },
  bubbleInline: {
    // The dock bubble positions itself absolutely above the tab bar; inside
    // the chat column it becomes a normal in-flow card the composer hugs.
    position: 'relative',
    left: undefined,
    right: undefined,
    bottom: undefined,
    marginBottom: spacing.sm,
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
  sidebarScrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.scrim,
  },
  sidebarPanel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.glassStrong,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.hairlineSoft,
  },
  sidebarTop: {
    paddingBottom: spacing.sm,
  },
  sidebarOptions: {
    gap: 2,
  },
  sidebarLine: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.hairlineSoft,
  },
  sidebarScroll: {
    flex: 1,
  },
  sidebarScrollContent: {
    flexGrow: 1,
    paddingVertical: spacing.sm,
  },
  sidebarSectionTitle: {
    ...type.bodySm,
    fontSize: 14,
    fontFamily: fonts.bodySemiBold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 1.1,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
  sidebarEmpty: {
    ...type.bodySm,
    color: colors.textSecondary,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  sidebarChatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
  sidebarChatRowActive: {
    backgroundColor: colors.surface,
  },
  sidebarChatIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sidebarChatTitle: {
    ...type.heading,
    fontSize: 20,
    color: colors.text,
    flex: 1,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  composerField: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  composerSend: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerSendBusy: {
    opacity: 0.55,
  },
  resultsScroll: {
    flex: 1,
  },
  resultsWrap: {
    flex: 1,
    gap: spacing.xs,
  },
  resultsList: {
    paddingVertical: spacing.sm,
  },
  moreFooter: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    gap: 4,
  },
  moreFooterText: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  moreFooterAction: {
    ...type.bodySm,
    color: colors.accent,
    fontFamily: fonts.bodySemiBold,
  },
  historyWrap: {
    flex: 1,
    paddingTop: spacing.xs,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  clearLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: colors.accent,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.sm,
  },
  historyMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
    minWidth: 0,
    paddingVertical: 2,
    borderRadius: radius.xs,
  },
  historyText: {
    flex: 1,
    ...type.body,
    color: colors.text,
  },
  suggestWrap: {
    marginTop: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  suggestLabel: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  suggestRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
    maxWidth: 320,
  },
  suggestChip: {
    paddingHorizontal: 14,
    height: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairline,
    maxWidth: 140,
  },
  suggestText: {
    ...type.bodySm,
    color: colors.text,
  },
  searchBody: {
    flex: 1,
  },
  // Suggestions are a vertical list — capped to 5 rows (~180px) so results
  // never get pushed off screen; overflow scrolls inside this block.
  suggestList: {
    maxHeight: 180,
    paddingVertical: spacing.xs,
  },
  suggestItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.sm,
  },
  suggestItemText: {
    flex: 1,
    ...type.body,
    color: colors.text,
  },
  retryButton: {
    marginTop: spacing.lg,
    height: 44,
    paddingHorizontal: 28,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryLabel: {
    ...type.body,
    fontFamily: fonts.bodyBold,
    color: colors.accentInk,
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
    paddingHorizontal: spacing.md,
    minWidth: 64,
    borderRadius: radius.md,
  },
  tabItemActive: {
    backgroundColor: colors.accentSoft,
  },
  tabLabel: {
    ...type.label,
  },
});
