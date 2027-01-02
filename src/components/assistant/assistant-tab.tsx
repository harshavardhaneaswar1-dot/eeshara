import * as Clipboard from 'expo-clipboard';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { File as ExpoFile, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  NoApiKeysError,
  requestChatReply,
  type ChatAttachment,
  type ChatLibraryActionResult,
  type ChatLibraryPlaylist,
  type ChatLibrarySnapshot,
  type ChatLibraryTrack,
  type ChatLibraryUpdate,
  type ChatMergeResult,
  type ChatMusicResult,
  type ChatMusicSearchResult,
  type ChatMusicState,
  type ChatMusicTrack,
  type ChatPlaybackAction,
  type ChatPlaybackResult,
  type ChatPlaylistAction,
  type ChatQueueResult,
  type ChatSleepTimerAction,
  type ChatToolStatus,
} from '@/api/chat-ai';
import { isSupportedUpload, prepareChatAttachment } from '@/api/chat-attachments';
import { resolveMusicLink } from '@/api/music-link';
import { isLocalTrack, type Track } from '@/api/types';
import { IS_WEB } from '@/api/web-proxy';
import { searchYouTube } from '@/api/youtube';
import { AssistantDrawer } from '@/components/assistant/assistant-drawer';
import { ChatPanel } from '@/components/chat/chat-panel';
import { toolStatusText } from '@/components/chat/thinking-indicator';
import { VoiceStatusCard } from '@/components/assistant/voice-status-card';
import { FilePickSheet } from '@/components/files/file-pick-sheet';
import { ModelPicker } from '@/components/model-picker';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { useToast } from '@/components/toast';
import { TrackMenuButton } from '@/components/track-menu-button';
import { control, radius, spacing, type } from '@/constants/tokens';
import { runSearch } from '@/hooks/use-track-search';
import { fetchPlaylistTracks } from '@/hooks/use-playlist-tracks';
import { useSpeech } from '@/hooks/use-speech';
import { useVoiceInput } from '@/hooks/use-voice-input';
import {
  PROVIDERS,
  getAllApiKeys,
  getAvailableApiKeys,
  type ProviderId,
  type ProviderKeys,
} from '@/state/api-keys';
import {
  createChatSessionId,
  deleteChatSession,
  loadChatSessions,
  saveChatSession,
  setChatSessionPinned,
  type ChatConversationSummary,
  type ChatSession,
  type ChatSessionMessage,
} from '@/state/chat-sessions';
import { useDownloadsActions, useDownloadsShelf } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import {
  chatModel,
  loadChatModel,
  saveChatModel,
  type ChatModelId,
} from '@/state/model-choice';
import { usePlayStats } from '@/state/play-stats';
import { usePlayerActions } from '@/state/player';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';
import { normalizeText } from '@/utils/track-text';
import { confirm } from '@/utils/confirm';
import {
  addAutomaticMemories,
  getMemoryRevision,
  loadAutoMemoryEnabled,
  loadMemory,
} from '@/state/memory';
import {
  assessCompression,
  buildFallbackHistory,
  estimateTextTokens,
} from '@/intelligence/compression/context-budget';
import { generateConversationSummary } from '@/intelligence/compression/summary-generator';
import { optimizeContextParts } from '@/intelligence/optimization/context-optimizer';
import { retrieveRelevantMemories } from '@/intelligence/memory/retriever';
import { extractMemoryCandidates } from '@/intelligence/memory/memory-extractor';
import {
  formatConversationExcerpts,
  retrieveConversationExcerpts,
  type RetrievedConversationExcerpt,
} from '@/intelligence/retrieval/conversation-retriever';
import { loadIndexedDocuments, searchIndexedDocuments } from '@/intelligence/rag/document-store';
import {
  compressEmbedding,
  embedSearchQuery,
} from '@/intelligence/embeddings/gemini-embeddings';
import { recordIntelligenceIssue } from '@/intelligence/observability';
import { recordIntelligenceMetric } from '@/intelligence/metrics';
import {
  extractIndexedDocumentSources,
  searchIndexedKnowledge,
} from '@/intelligence/rag/search-tool';
import { buildRetrievalQuery } from '@/intelligence/retrieval/query-context';

type ChatMessage = ChatSessionMessage & {
  /** Transient UI flag: this reply should reveal letter by letter. */
  reveal?: boolean;
};

/** One pick can carry up to seven attachments. */
const MAX_UPLOAD_FILES = 7;

type NotesReplyParts = {
  before: string;
  notes: string;
  after: string;
};

/**
 * A notes reply may keep one short line of chat around a notes fence. Split
 * it so conversation renders outside the card and only the notes body goes
 * inside. The tilde fence is preferred because notes can contain code fences;
 * the backtick form is accepted when a model falls back to it.
 */
function splitNotesReply(text: string): NotesReplyParts {
  const match =
    /~{3,}[ \t]*notes[^\n]*\n([\s\S]*?)\n?~{3,}/i.exec(text) ??
    /`{3,}[ \t]*notes[^\n]*\n([\s\S]*)`{3,}/i.exec(text);
  if (!match) {
    // If only the opening fence survived, still keep the intro outside and
    // drop a stray closing fence from the body.
    const openOnly = /^[ \t]*[~`]{3,}[ \t]*notes?[^\n]*\n/im.exec(text);
    if (openOnly) {
      return {
        before: text.slice(0, openOnly.index).trim(),
        notes: text
          .slice(openOnly.index + openOnly[0].length)
          .replace(/\n?[ \t]*[~`]{3,}[ \t]*$/i, '')
          .trim(),
        after: '',
      };
    }
    // If the model ignored the fence entirely, still keep its short intro
    // outside the card by splitting at the first Markdown heading.
    const heading = /^#{1,6}\s+\S/m.exec(text);
    if (heading && heading.index > 0) {
      return {
        before: text.slice(0, heading.index).trim(),
        notes: text.slice(heading.index).trim(),
        after: '',
      };
    }
    return { before: '', notes: text.trim(), after: '' };
  }
  const notes = (match[1] ?? '').trim();
  return {
    before: text.slice(0, match.index).trim(),
    notes: notes || text.trim(),
    after: text.slice(match.index + match[0].length).trim(),
  };
}

/** The same reply flattened for announcements, shares and history previews. */
function plainNotesReply(text: string): string {
  const { before, notes, after } = splitNotesReply(text);
  return [before, notes, after].filter(Boolean).join('\n\n');
}

/** "4m ago" for Recent chats — no date library, no extra state. */
function formatSessionAge(updatedAt: number): string {
  const elapsed = Date.now() - updatedAt;
  if (elapsed < 60_000) return 'Just now';
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  if (elapsed < 7 * 86_400_000) return `${Math.floor(elapsed / 86_400_000)}d ago`;
  return new Date(updatedAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

type SessionGroup = {
  key: string;
  label: string;
  sessions: ChatSession[];
};

const DAY_MS = 86_400_000;

/**
 * Calendar-day buckets for Recent chats, newest first. `updatedAt` is a local
 * timestamp, so "Today" starts at the device's midnight — not 24 hours ago.
 * Empty groups are dropped so the list never shows a bare heading.
 */
function groupSessionsByDate(sessions: ChatSession[]): SessionGroup[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: { key: string; label: string; min: number; sessions: ChatSession[] }[] = [
    { key: 'today', label: 'Today', min: today, sessions: [] },
    { key: 'yesterday', label: 'Yesterday', min: today - DAY_MS, sessions: [] },
    { key: 'week', label: 'Previous 7 days', min: today - 6 * DAY_MS, sessions: [] },
    { key: 'month', label: 'Previous 30 days', min: today - 29 * DAY_MS, sessions: [] },
    { key: 'older', label: 'Older', min: Number.NEGATIVE_INFINITY, sessions: [] },
  ];
  for (const session of sessions) {
    const bucket = buckets.find((item) => session.updatedAt >= item.min) ?? buckets[4];
    bucket.sessions.push(session);
  }
  return buckets.filter((bucket) => bucket.sessions.length > 0);
}

/** Last line, or the message that matched the search, flattened to one row. */
function sessionPreview(session: ChatSession, query: string): string {
  const needle = normalizeText(query.trim());
  const matched = needle
    ? session.messages.find((message) => normalizeText(message.text).includes(needle))
    : null;
  const source = matched ?? session.messages[session.messages.length - 1];
  const text = source?.text ?? '';
  const plain = source?.kind === 'notes' ? plainNotesReply(text) : text;
  return plain.replace(/\s+/g, ' ').trim();
}

/**
 * Copy a stored conversation into a fresh, recently-updated session. Kept
 * outside the component so the timestamp is not read while rendering.
 */
function copyChatSession(session: ChatSession): ChatSession {
  return {
    ...session,
    id: createChatSessionId(),
    title: `${session.title} copy`.slice(0, 44),
    updatedAt: Date.now(),
    // A copy is a new conversation; it should not inherit the drawer pin.
    pinned: false,
  };
}

function toChatTrack(track: Track): ChatMusicTrack {
  return { title: track.title, artist: track.artist, source: track.source };
}

/** Direct link for a stored track, when the catalog gave us one. */
function trackLink(track: Track): string | undefined {
  if (track.permaUrl) return track.permaUrl;
  if (track.source === 'youtube' && track.videoId && !isLocalTrack(track)) {
    return `https://www.youtube.com/watch?v=${track.videoId}`;
  }
  return undefined;
}

function toLibraryTrack(track: Track, count?: number): ChatLibraryTrack {
  const url = trackLink(track);
  return {
    title: track.title,
    artist: track.artist,
    source: track.source,
    ...(url ? { url } : {}),
    ...(count != null ? { count } : {}),
  };
}

/**
 * Finds one saved playlist by id or title — forgiving on both sides: case,
 * spacing and partial titles all match ("playlist 1" finds "Playlist1").
 * Exact names win over partial ones, and among partials the most specific
 * (shortest) title wins, so "love" prefers "love songs" over a list whose
 * name merely mentions love.
 */
function findSavedPlaylist(
  list: SavedPlaylist[],
  query: string,
): SavedPlaylist | null {
  const raw = query.trim();
  if (!raw) return null;
  const byId = list.find((item) => item.id === raw);
  if (byId) return byId;
  const needle = normalizeText(raw);
  const flatNeedle = needle.replace(/\s+/g, '');
  if (!needle) return null;
  const exact = list.find((item) => normalizeText(item.title) === needle);
  if (exact) return exact;
  const flatExact = list.find(
    (item) => flatNeedle.length > 0 && normalizeText(item.title).replace(/\s+/g, '') === flatNeedle,
  );
  if (flatExact) return flatExact;
  const partials = list
    .filter((item) => {
      const flat = normalizeText(item.title).replace(/\s+/g, '');
      return (
        normalizeText(item.title).includes(needle) ||
        (flatNeedle.length > 0 && flat.includes(flatNeedle))
      );
    })
    .sort((a, b) => a.title.length - b.title.length);
  return partials[0] ?? null;
}

function toLibraryPlaylist(playlist: SavedPlaylist): ChatLibraryPlaylist {
  return {
    id: playlist.id,
    title: playlist.title,
    kind: playlist.kind,
    source: playlist.source,
    count: playlist.count,
  };
}

/**
 * Chat models occasionally answer with HTML fragments — inline `<font>` or
 * `<br>` tags especially. The clipboard should carry the words, not the
 * markup: tags are dropped, block closers become line breaks, and the few
 * entities models actually emit are decoded. Markdown is left untouched so
 * links keep working after a paste.
 */
function markupToPlainText(text: string): string {
  return text
    .replace(/(?:<|&lt;)\s*image\s*(?:>|&gt;)/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

export function AssistantTab() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [summary, setSummary] = useState<ChatConversationSummary | null>(null);
  // True while a provider request is in flight — drives the typing row and
  // blocks a second send until the reply lands.
  const [busy, setBusy] = useState(false);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  // The tool the assistant is currently running, if any.
  const [toolStatus, setToolStatus] = useState<ChatToolStatus | null>(null);
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // Attachments from the latest turn, kept so Retry can resend the same files
  // without asking the user to pick them again.
  const lastAttachmentsRef = useRef<ChatAttachment[]>([]);
  const pendingChatSaveRef = useRef<ChatSession | null>(null);
  const chatSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatSaveFailedRef = useRef(false);
  /**
   * Titles that must survive autosave. The autosave effect derives a title
   * from the first user line, which would overwrite a renamed chat (or a
   * duplicated copy) on the next message. Seeded when a stored chat is opened
   * and updated by Rename/Duplicate.
   */
  const renamedTitlesRef = useRef<Map<string, string>>(new Map());
  const [activeSessionId, setActiveSessionId] = useState(createChatSessionId);
  // Persisted conversations, newest first - the sheet's Recent chats list.
  const [recentSessions, setRecentSessions] = useState<ChatSession[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const deferredHistoryQuery = useDeferredValue(historyQuery);
  const [draft, setDraft] = useState('');
  const [modelChoice, setModelChoice] = useState<ChatModelId>('auto');
  // The banner waits for both async reads so it never names the wrong provider.
  const [modelLoaded, setModelLoaded] = useState(false);
  const [lastModel, setLastModel] = useState<ChatModelId | null>(null);
  const [apiKeys, setApiKeys] = useState<ProviderKeys | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<DocumentPickerAsset[]>([]);
  // Attach sheet: the phone's own file scan instead of the system picker,
  // whose MIUI "Recent" view hides most files.
  const [attachSheetVisible, setAttachSheetVisible] = useState(false);
  const [sheetVisible, setSheetVisible] = useState(false);
  // A failed request can still flag a provider whose stored key was rejected;
  // focus/key edits clear it, and the availability check below owns the rest.
  const [keyErrorProvider, setKeyErrorProvider] = useState<ProviderId | null>(null);

  const selectedModel = chatModel(modelChoice);
  // Card title while a reply is pending: the chosen route, or "Auto" when the
  // provider chain picks a model behind the scenes.
  const thinkingModelName = modelChoice === 'auto' ? 'Auto' : selectedModel.label;
  // Gemini Auto can use Gemini or FreeAI for text; file attachments still need
  // Gemini because it is the only provider wired for inline files.
  const requiredProviders: ProviderId[] = selectedModel.provider
    ? [selectedModel.provider]
    : pendingAttachments.length > 0
      ? ['gemini']
      : ['gemini', 'freeai'];
  const keyProviderName = requiredProviders
    .map((id) => PROVIDERS.find((item) => item.id === id)?.name ?? id)
    .join(' or ');
  const needsKey =
    apiKeys !== null &&
    modelLoaded &&
    (requiredProviders.every((id) => !apiKeys[id]) ||
      (keyErrorProvider !== null && requiredProviders.includes(keyErrorProvider)));
  const player = usePlayerActions();
  const toast = useToast();
  const favorites = useFavorites();
  const downloadsShelf = useDownloadsShelf();
  const downloadsActions = useDownloadsActions();
  const playStats = usePlayStats();
  const playlists = useSavedPlaylists();

  // Read-aloud pauses whatever is playing and restores it only if this hook
  // paused it. Talking over music helps nobody, but resuming a deliberately
  // paused player would be worse.
  const resumeAfterSpeechRef = useRef(false);
  const speech = useSpeech({
    onStart: () => {
      if (resumeAfterSpeechRef.current) return;
      const snapshot = player.getState();
      if (!snapshot.isPlaying) return;
      resumeAfterSpeechRef.current = true;
      player.pause();
    },
    onEnd: () => {
      if (!resumeAfterSpeechRef.current) return;
      resumeAfterSpeechRef.current = false;
      player.resume();
    },
  });

  const voice = useVoiceInput({
    onTranscript: (text) => {
      setDraft((previous) => {
        const base = previous.trimEnd();
        return base ? `${base} ${text}` : text;
      });
      haptics.light();
      AccessibilityInfo.announceForAccessibility('Transcript added to your message');
    },
    onError: (message) => toast(message, 'error'),
    pausePlayback: () => {
      const snapshot = player.getState();
      if (!snapshot.isPlaying) return false;
      player.pause();
      return true;
    },
    resumePlayback: () => player.resume(),
  });

  // Copy a cleaned version of the source text — markup stripped so the
  // clipboard reads clean, while links and list markers stay useful when
  // the reply is pasted somewhere else.
  const copyMessage = async (text: string): Promise<boolean> => {
    try {
      await Clipboard.setStringAsync(markupToPlainText(text));
      haptics.light();
      toast('Copied to clipboard');
      return true;
    } catch {
      toast('That text could not be copied.', 'error');
      return false;
    }
  };

  useEffect(() => {
    if (!busy || !toolStatus) return;
    AccessibilityInfo.announceForAccessibility(toolStatusText(toolStatus));
  }, [busy, toolStatus]);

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
      if (!cancelled) {
        setModelChoice(choice);
        setModelLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const flushPendingChatSave = useCallback(() => {
    if (chatSaveTimerRef.current) {
      clearTimeout(chatSaveTimerRef.current);
      chatSaveTimerRef.current = null;
    }
    const payload = pendingChatSaveRef.current;
    if (!payload) return;
    pendingChatSaveRef.current = null;
    void saveChatSession(payload, () => {
      if (chatSaveFailedRef.current) return;
      chatSaveFailedRef.current = true;
      toast('This chat could not be saved on this device. Free up some storage and try again.', 'error');
    }).then((sessions) => {
      if (chatSaveFailedRef.current) {
        chatSaveFailedRef.current = false;
        return;
      }
      setRecentSessions(sessions);
    });
  }, [toast]);

  const cancelPendingChatSave = useCallback(() => {
    if (chatSaveTimerRef.current) {
      clearTimeout(chatSaveTimerRef.current);
      chatSaveTimerRef.current = null;
    }
    pendingChatSaveRef.current = null;
  }, []);

  // Mirror the open conversation into storage after every send, so Recent
  // chats survives reloads. A greeting-only log isn't worth saving. Pending
  // saves are flushed when switching conversations or leaving the screen so
  // a just-sent message is not lost inside the debounce window.
  useEffect(() => {
    const pending = pendingChatSaveRef.current;
    if (pending && pending.id !== activeSessionId) flushPendingChatSave();
    if (chatSaveTimerRef.current) {
      clearTimeout(chatSaveTimerRef.current);
      chatSaveTimerRef.current = null;
    }
    const firstUser = messages.find((message) => message.role === 'user');
    if (!firstUser) {
      pendingChatSaveRef.current = null;
      return;
    }
    const derivedTitle =
      firstUser.text.split('\n')[0].replace(/^📎\s*/, '').trim().slice(0, 44) ||
      firstUser.attachments?.[0]?.name ||
      'New chat';
    const title = renamedTitlesRef.current.get(activeSessionId) ?? derivedTitle;

    const persistedMessages = messages.map((message) => {
      if (message.reveal === undefined) return message;
      const copy = { ...message };
      delete copy.reveal;
      return copy;
    });

    pendingChatSaveRef.current = {
      id: activeSessionId,
      title,
      messages: persistedMessages,
      summary: summary ?? undefined,
      updatedAt: Date.now(),
    };
    chatSaveTimerRef.current = setTimeout(() => {
      chatSaveTimerRef.current = null;
      flushPendingChatSave();
    }, 1000);

    return () => {
      if (chatSaveTimerRef.current) {
        clearTimeout(chatSaveTimerRef.current);
        chatSaveTimerRef.current = null;
      }
    };
  }, [activeSessionId, messages, summary, flushPendingChatSave]);

  useEffect(() => () => flushPendingChatSave(), [flushPendingChatSave]);

  // Reload keys whenever the tab regains focus (returning from API keys), so
  // the model picker reflects a key that was just added or removed.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      getAvailableApiKeys().then((keys) => {
        if (!cancelled) {
          setApiKeys(keys);
          setKeyErrorProvider(null);
        }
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
    setStreamingText(null);
  };

  // Stop keeps whatever text already streamed instead of discarding it.
  const stopCurrentReply = () => {
    const partial = streamingText;
    cancelChatRequest();
    if (partial && partial.trim()) {
      const text = partial;
      setMessages((previous) => [
        ...previous,
        {
          role: 'bot',
          text,
          variants: [text],
          variantIndex: 0,
          interrupted: true,
        },
      ]);
    }
  };

  const resetConversation = () => {
    cancelChatRequest();
    speech.stop();
    lastAttachmentsRef.current = [];
    setActiveSessionId(createChatSessionId());
    setMessages([]);
    setSummary(null);
    setDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setKeyErrorProvider(null);
  };

  // Closing the sheet abandons an in-progress rename instead of leaving a
  // half-edited row waiting the next time history opens.
  const closeChatSheet = () => {
    setSheetVisible(false);
    setRenamingId(null);
    setRenameDraft('');
  };

  const startNewChat = () => {
    haptics.light();
    resetConversation();
    closeChatSheet();
  };

  const openSidebarPage = (path: '/memory' | '/persona' | '/api-keys' | '/settings') => {
    haptics.light();
    closeChatSheet();
    router.push(path);
  };

  const openChatSession = (session: ChatSession) => {
    haptics.light();
    cancelChatRequest();
    speech.stop();
    lastAttachmentsRef.current = [];
    // Treat the stored title as authoritative for this conversation.
    renamedTitlesRef.current.set(session.id, session.title);
    setActiveSessionId(session.id);
    setMessages(session.messages);
    setSummary(session.summary ?? null);
    setDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setKeyErrorProvider(null);
    closeChatSheet();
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
    if (session.id === activeSessionId) cancelPendingChatSave();
    let failed = false;
    const sessions = await deleteChatSession(session.id, () => {
      failed = true;
      toast('That chat could not be deleted from storage.', 'error');
    });
    if (failed) return;
    renamedTitlesRef.current.delete(session.id);
    setRecentSessions(sessions);
    if (session.id === activeSessionId) resetConversation();
  };

  const startRename = (session: ChatSession) => {
    haptics.light();
    setRenamingId(session.id);
    setRenameDraft(session.title);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft('');
  };

  // Rename keeps `updatedAt` so a title edit does not reorder Recent chats.
  const saveRename = async (session: ChatSession) => {
    const title = renameDraft.trim().replace(/\s+/g, ' ').slice(0, 44);
    if (!title || title === session.title) {
      cancelRename();
      return;
    }
    let failed = false;
    const sessions = await saveChatSession({ ...session, title }, () => {
      failed = true;
      toast('That chat could not be renamed because storage is unavailable.', 'error');
    });
    if (failed) return;
    renamedTitlesRef.current.set(session.id, title);
    setRecentSessions(sessions);
    setHistoryQuery('');
    cancelRename();
    haptics.light();
    toast('Chat renamed');
  };

  const duplicateChat = async (session: ChatSession) => {
    haptics.light();
    const copy = copyChatSession(session);
    renamedTitlesRef.current.set(copy.id, copy.title);
    let failed = false;
    const sessions = await saveChatSession(copy, () => {
      failed = true;
      toast('That chat could not be duplicated because storage is unavailable.', 'error');
    });
    if (failed) return;
    setRecentSessions(sessions);
    toast('Chat duplicated');
  };

  const togglePin = async (session: ChatSession) => {
    haptics.light();
    let failed = false;
    const sessions = await setChatSessionPinned(session.id, !session.pinned, () => {
      failed = true;
      toast('That chat setting could not be saved on this device.', 'error');
    });
    if (failed) return;
    setRecentSessions(sessions);
    toast(session.pinned ? 'Chat unpinned' : 'Chat pinned');
  };

  const shareChat = async (session: ChatSession) => {
    const transcript = session.messages
      .map((message) => {
        const text =
          message.kind === 'notes' ? plainNotesReply(message.text) : message.text;
        const names = (message.attachments ?? []).map((file) => file.name).join(', ');
        return `${message.role === 'user' ? 'You' : 'Eeshara'}: ${[names, text]
          .filter(Boolean)
          .join('\n')}`;
      })
      .join('\n\n');
    try {
      await Share.share({ message: transcript });
    } catch {
      toast('That chat could not be shared.', 'error');
    }
  };

  const chooseModel = (choice: ChatModelId) => {
    setModelChoice(choice);
    setKeyErrorProvider(null);
    saveChatModel(choice);
  };

  // Chat playback: resolve the AI's link, then hand the queue to the player.
  // Errors bubble back to chat-ai as a tool result, so the model can explain.
  const playMusicFromChat = async (url: string): Promise<ChatMusicResult> => {
    const resolved = await resolveMusicLink(url);
    if (resolved.kind === 'track') {
      const { track } = resolved;
      // A song the AI starts also brings its YouTube suggestions, so the
      // queue never dead-ends after one track.
      player.playTrack(track, { forceYouTubeRelated: true });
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

  // The model can also start one of the saved playlists directly. Custom
  // lists have no link at all — their tracks resolve locally; link playlists
  // fetch fresh from their source (never the Home preview's capped cache).
  const playPlaylistFromChat = async (query: string): Promise<ChatMusicResult> => {
    const target = findSavedPlaylist(playlists.getPlaylists(), query);
    if (!target) {
      const names = playlists
        .getPlaylists()
        .map((item) => `“${item.title}”`)
        .join(', ');
      throw new Error(
        `No saved playlist matches “${query.trim()}”` +
          (names ? `. Saved playlists: ${names}.` : ' — the library has none yet.'),
      );
    }
    const tracks = await fetchPlaylistTracks(target);
    if (tracks.length === 0) {
      throw new Error(`“${target.title}” has no playable songs yet.`);
    }
    player.playFromList(tracks, 0);
    toast('Playlist loaded');
    return {
      kind: 'playlist',
      title: target.title,
      source: target.source,
      count: tracks.length,
      firstTitle: tracks[0]?.title ?? '',
    };
  };

  // The model can also combine any number of saved playlists into a fresh
  // custom list. Every side loads fully (custom resolves locally, links fetch
  // fresh) and the originals stay in the library — merging is non-destructive.
  const mergePlaylistsFromChat = async (
    queries: string[],
    title?: string,
  ): Promise<ChatMergeResult> => {
    const list = playlists.getPlaylists();
    const targets: SavedPlaylist[] = [];
    for (const query of queries) {
      const target = findSavedPlaylist(list, query);
      if (!target) {
        const names = list.map((item) => `“${item.title}”`).join(', ');
        throw new Error(
          `No saved playlist matches “${query.trim()}”` +
            (names ? `. Saved playlists: ${names}.` : ' — the library has none yet.'),
        );
      }
      if (!targets.some((item) => item.id === target.id)) targets.push(target);
    }
    if (targets.length < 2) {
      throw new Error('Name at least two different playlists to combine.');
    }
    const parts = await Promise.all(targets.map((target) => fetchPlaylistTracks(target)));
    if (parts.every((tracks) => tracks.length === 0)) {
      throw new Error(
        `All of ${targets.map((item) => `“${item.title}”`).join(', ')} are empty.`,
      );
    }
    // Same-platform rows dedupe by id; a song saved from both JioSaavn and
    // YouTube keeps both rows — they are different files, not duplicates.
    const seen = new Set<string>();
    const merged: Track[] = [];
    let skipped = 0;
    for (const tracks of parts) {
      for (const track of tracks) {
        if (seen.has(track.id)) {
          skipped += 1;
          continue;
        }
        seen.add(track.id);
        merged.push(track);
      }
    }
    const name = (title?.trim() || targets.map((item) => item.title).join(' + ')).slice(0, 60);
    playlists.createPlaylist(name, merged);
    toast(`Merged into ${name}`);
    return {
      title: name,
      sources: targets.map((item) => item.title),
      count: merged.length,
      skipped,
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
            (track.source === 'youtube' && track.videoId && !isLocalTrack(track)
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
          if (track.source !== 'youtube' || isLocalTrack(track)) return [];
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
    async (action: ChatPlaybackAction): Promise<ChatPlaybackResult> => {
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
        case 'clear_queue': {
          const upcoming = snapshot.queue.length - snapshot.currentIndex - 1;
          if (upcoming <= 0) return result(true, 'The upcoming queue is already empty.');
          const ok = await confirm({
            title: 'Clear the queue?',
            message: `${upcoming} upcoming ${
              upcoming === 1 ? 'song' : 'songs'
            } will be removed. The current song keeps playing.`,
            confirmLabel: 'Clear',
            destructive: true,
          });
          if (!ok) {
            return {
              action: action.action,
              ok: false,
              cancelled: true,
              detail: 'The user cancelled clearing the queue.',
            };
          }
          player.clearQueue();
          return result(true, 'Cleared the upcoming queue.');
        }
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
        // Same rule as play_music: the AI's first song seeds its YouTube
        // suggestions into the queue.
        player.playTrack(track, { forceYouTubeRelated: true });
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

  // ---- Library, playlist and sleep-timer tools ----------------------------

  // Everything here reads the contexts as they were when the turn began.
  // Playlist lookups go through the ref-backed getter so a playlist created
  // earlier in the same tool turn is visible to the next round.
  const sourceLibraryTracks = (source: ChatPlaylistAction['source']): Track[] => {
    switch (source) {
      case 'favorites':
        return favorites.favorites;
      case 'downloads':
        return downloadsShelf.downloadedTracks;
      case 'history':
        return playStats.recentTracks;
      case 'top':
        return playStats.topTracks;
      default:
        return [];
    }
  };

  const resolveLibraryTracks = async (
    urls: string[],
  ): Promise<{ tracks: Track[]; failed: number }> => {
    const tracks: Track[] = [];
    let failed = 0;
    for (const url of urls) {
      try {
        const resolved = await resolveMusicLink(url);
        if (resolved.kind === 'track') tracks.push(resolved.track);
        else tracks.push(...resolved.playlist.tracks);
      } catch {
        failed += 1;
      }
    }
    return { tracks, failed };
  };

  const resolveLibraryTrack = async (url: string): Promise<Track> => {
    const resolved = await resolveMusicLink(url);
    if (resolved.kind === 'playlist') {
      throw new Error('That is a playlist link; send one song link instead.');
    }
    return resolved.track;
  };

  const matchPlaylists = (needle: string | undefined): SavedPlaylist[] => {
    const all = playlists.getPlaylists();
    const raw = (needle ?? '').trim();
    if (!raw) return [];
    const byId = all.find((item) => item.id === raw);
    if (byId) return [byId];
    const query = normalizeText(raw);
    const exact = all.filter((item) => normalizeText(item.title) === query);
    if (exact.length > 0) return exact;
    return all.filter((item) => normalizeText(item.title).includes(query));
  };

  const playlistMatchFailure = (
    action: ChatPlaylistAction,
    matches: SavedPlaylist[],
  ): ChatLibraryActionResult => {
    if (matches.length === 0) {
      return {
        action: action.action,
        ok: false,
        detail: `No saved playlist matches “${action.playlist ?? ''}”.`,
      };
    }
    return {
      action: action.action,
      ok: false,
      detail: `Several playlists match: ${matches
        .slice(0, 5)
        .map((item) => `“${item.title}”`)
        .join(', ')}. Ask the user which one they mean.`,
    };
  };

  const getLibraryFromHost = async (): Promise<ChatLibrarySnapshot> => {
    const week = playStats.playsSince(Date.now() - 6 * DAY_MS);
    return {
      playlists: playlists.getPlaylists().map(toLibraryPlaylist),
      favorites: favorites.favorites.map((track) => toLibraryTrack(track)),
      downloads: downloadsShelf.downloadedTracks.map((track) => toLibraryTrack(track)),
      history: playStats.recentTracks.map((track) => toLibraryTrack(track)),
      top: playStats.topTracks.map((track) =>
        toLibraryTrack(track, playStats.counts[track.id]),
      ),
      stats: {
        totalPlays: playStats.totalPlays,
        distinctTracks: playStats.distinctTracks,
        weekPlays: week.total,
        days: week.days,
        weekTop: week.top.map((entry) => toLibraryTrack(entry.track, entry.count)),
      },
    };
  };

  const updateLibraryFromHost = async (
    action: ChatLibraryUpdate,
  ): Promise<ChatLibraryActionResult> => {
    let target: Track | null = player.getState().current;
    if (action.url) {
      try {
        target = await resolveLibraryTrack(action.url);
      } catch (error) {
        return {
          action: action.action,
          ok: false,
          detail:
            error instanceof Error ? error.message : 'That song link could not be resolved.',
        };
      }
    }
    if (!target) {
      return {
        action: action.action,
        ok: false,
        detail: 'Nothing is playing and no song link was provided.',
      };
    }
    const track = target;

    if (action.action === 'favorite' || action.action === 'unfavorite') {
      const saved = favorites.favorites.some((item) => item.id === track.id);
      if (action.action === 'favorite' && saved) {
        return {
          action: action.action,
          ok: true,
          detail: `“${track.title}” is already in favorites.`,
        };
      }
      if (action.action === 'unfavorite' && !saved) {
        return {
          action: action.action,
          ok: true,
          detail: `“${track.title}” is not in favorites.`,
        };
      }
      favorites.toggleFavorite(track);
      return {
        action: action.action,
        ok: true,
        detail:
          action.action === 'favorite'
            ? `Added “${track.title}” to favorites.`
            : `Removed “${track.title}” from favorites.`,
      };
    }

    const downloaded = downloadsShelf.downloadedTracks.some((item) => item.id === track.id);
    const downloading = downloadsShelf.activeTracks.some((item) => item.id === track.id);
    if (action.action === 'download') {
      if (downloaded) {
        return {
          action: action.action,
          ok: true,
          detail: `“${track.title}” is already downloaded.`,
        };
      }
      if (downloading) {
        return {
          action: action.action,
          ok: true,
          detail: `“${track.title}” is already downloading.`,
        };
      }
      downloadsActions.toggleDownload(track);
      return {
        action: action.action,
        ok: true,
        detail: `Downloading “${track.title}” for offline listening.`,
      };
    }

    if (!downloaded) {
      return {
        action: action.action,
        ok: false,
        detail: `“${track.title}” is not downloaded.`,
      };
    }
    const ok = await confirm({
      title: 'Remove download?',
      message: `“${track.title}” will no longer be available offline.`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) {
      return { action: action.action, ok: false, cancelled: true, detail: 'Cancelled.' };
    }
    downloadsActions.toggleDownload(track);
    return {
      action: action.action,
      ok: true,
      detail: `Removed the download of “${track.title}”.`,
    };
  };

  const managePlaylistFromHost = async (
    action: ChatPlaylistAction,
  ): Promise<ChatLibraryActionResult> => {
    const notFound = (detail: string): ChatLibraryActionResult => ({
      action: action.action,
      ok: false,
      detail,
    });

    if (action.action === 'create') {
      const title = (action.title ?? '').trim();
      if (!title) return notFound('A playlist name is required.');
      if (
        playlists
          .getPlaylists()
          .some((item) => normalizeText(item.title) === normalizeText(title))
      ) {
        return notFound(`A playlist named “${title}” already exists.`);
      }
      let tracks = action.source ? sourceLibraryTracks(action.source) : [];
      let failed = 0;
      if (!action.source && action.urls?.length) {
        const resolved = await resolveLibraryTracks(action.urls);
        tracks = resolved.tracks;
        failed = resolved.failed;
      }
      const created = playlists.createPlaylist(title, tracks);
      const suffix =
        failed > 0
          ? ` ${failed} link${failed === 1 ? '' : 's'} could not be resolved.`
          : '';
      return {
        action: 'create',
        ok: true,
        detail: `Created “${created.title}” with ${created.count} ${
          created.count === 1 ? 'song' : 'songs'
        }.${suffix}`,
        playlist: toLibraryPlaylist(created),
      };
    }

    const matches = matchPlaylists(action.playlist);
    if (matches.length !== 1) return playlistMatchFailure(action, matches);
    const target = matches[0]!;

    if (action.action === 'rename') {
      const title = (action.title ?? '').trim();
      if (!title) return notFound('A new playlist name is required.');
      if (normalizeText(title) === normalizeText(target.title)) {
        return {
          action: action.action,
          ok: true,
          detail: `“${target.title}” already has that name.`,
        };
      }
      const duplicate = playlists
        .getPlaylists()
        .some(
          (item) =>
            item.id !== target.id && normalizeText(item.title) === normalizeText(title),
        );
      if (duplicate) return notFound(`Another playlist is already called “${title}”.`);
      playlists.renamePlaylist(target.id, title);
      const renamed = title.slice(0, 60);
      return {
        action: action.action,
        ok: true,
        detail: `Renamed “${target.title}” to “${renamed}”.`,
        playlist: { ...toLibraryPlaylist(target), title: renamed },
      };
    }

    if (action.action === 'delete') {
      const ok = await confirm({
        title: 'Delete playlist?',
        message: `“${target.title}” with ${target.count} ${
          target.count === 1 ? 'song' : 'songs'
        } will be removed.`,
        confirmLabel: 'Delete',
        destructive: true,
      });
      if (!ok) {
        return { action: action.action, ok: false, cancelled: true, detail: 'Cancelled.' };
      }
      playlists.removePlaylist(target.id);
      return {
        action: action.action,
        ok: true,
        detail: `Deleted “${target.title}”.`,
      };
    }

    if (action.action === 'add_tracks') {
      if (target.kind !== 'custom') {
        return notFound('Only custom playlists can be edited. Create a new one instead.');
      }
      let tracks = action.source ? sourceLibraryTracks(action.source) : [];
      let failed = 0;
      if (!action.source && action.urls?.length) {
        const resolved = await resolveLibraryTracks(action.urls);
        tracks = resolved.tracks;
        failed = resolved.failed;
      }
      if (tracks.length === 0) return notFound('No songs were provided to add.');
      const added = playlists.addTracksToPlaylist(target.id, tracks);
      const playlist = { ...toLibraryPlaylist(target), count: target.count + added };
      if (added === 0) {
        return {
          action: action.action,
          ok: true,
          detail: `No new songs were added; “${target.title}” already has them.`,
          playlist,
        };
      }
      const suffix =
        failed > 0
          ? ` ${failed} link${failed === 1 ? '' : 's'} could not be resolved.`
          : '';
      return {
        action: action.action,
        ok: true,
        detail: `Added ${added} ${added === 1 ? 'song' : 'songs'} to “${target.title}”.${suffix}`,
        playlist,
      };
    }

    // remove_track
    if (target.kind !== 'custom') {
      return notFound('Only custom playlists can be edited.');
    }
    const url = action.urls?.[0];
    if (!url) return notFound('A song link is required to remove a track.');
    let track: Track;
    try {
      track = await resolveLibraryTrack(url);
    } catch (error) {
      return notFound(
        error instanceof Error ? error.message : 'That song link could not be resolved.',
      );
    }
    const stored = (target.tracks ?? []).find(
      (item) =>
        item.id === track.id ||
        (Boolean(track.permaUrl) && item.permaUrl === track.permaUrl),
    );
    if (!stored) return notFound(`“${track.title}” is not in “${target.title}”.`);
    playlists.removeTrackFromPlaylist(target.id, stored.id);
    return {
      action: action.action,
      ok: true,
      detail: `Removed “${stored.title}” from “${target.title}”.`,
      playlist: { ...toLibraryPlaylist(target), count: Math.max(0, target.count - 1) },
    };
  };

  // The model can retitle the open conversation. Writes the live log so a
  // rename never reverts messages the debounced autosave has not flushed
  // yet, and `renamedTitlesRef` keeps the title across later autosaves.
  const renameChatFromHost = async (title: string): Promise<ChatLibraryActionResult> => {
    if (!activeSessionId) {
      return {
        action: 'rename_chat',
        ok: false,
        detail: 'Nothing saved to rename yet — send a message first.',
      };
    }
    let failed = false;
    const sessions = await saveChatSession({
      id: activeSessionId,
      title,
      messages,
      summary: summary ?? undefined,
      updatedAt: Date.now(),
    }, () => {
      failed = true;
    });
    if (failed) {
      return {
        action: 'rename_chat',
        ok: false,
        detail: 'The chat title could not be saved because device storage is unavailable.',
      };
    }
    renamedTitlesRef.current.set(activeSessionId, title);
    setRecentSessions(sessions);
    return {
      action: 'rename_chat',
      ok: true,
      detail: `Renamed this chat to “${title}”.`,
    };
  };

  const setSleepTimerFromChat = async (
    action: ChatSleepTimerAction,
  ): Promise<ChatLibraryActionResult> => {
    if (action.action === 'set') {
      const minutes = Math.round(action.minutes ?? 0);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) {
        return {
          action: action.action,
          ok: false,
          detail: 'Give a sleep-timer length between 1 and 720 minutes.',
        };
      }
      player.setSleepTimer(minutes);
      return {
        action: action.action,
        ok: true,
        detail: `Sleep timer set for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}; playback will pause then.`,
      };
    }
    if (action.action === 'end_of_track') {
      player.setSleepEndOfTrack();
      return {
        action: action.action,
        ok: true,
        detail: 'Playback will pause when the current song ends.',
      };
    }
    player.clearSleepTimer();
    return { action: action.action, ok: true, detail: 'Sleep timer cleared.' };
  };

  const handleVoicePress = async () => {
    // Read-aloud and recording both own the microphone/speaker; end speech
    // first so the recorder does not capture the assistant's own voice.
    if (speech.speaking) speech.stop();
    await voice.toggle();
  };

  // One assistant turn against a log that already ends with the user's words.
  // Send and Retry both funnel through here, so they walk the exact same
  // provider chain, tools and error handling.
  //
  // Chat runs on the saved provider keys: Gemini Auto walks 3.5 → 3.1
  // Flash-Lite with FreeAI Chat as fallback, and the header picker can pin a
  // FreeAI text-only route instead.
  // Failures land as a bot line so the log never hangs on a dead request.
  const runChatRequest = async (
    nextMessages: ChatMessage[],
    prepared: ChatAttachment[],
    regenerateIndex?: number,
  ) => {
    let streamedText = '';
    const startedAt = Date.now();
    const providerAttempts: { provider: string; model: string }[] = [];
    let retrievalMs = 0;
    let promptTokensEstimate = 0;
    let retrievedTokensEstimate = 0;
    let summarySavingsTokensEstimate = 0;
    let memoryFacts = 0;
    let conversationCount = 0;
    let documentChunks = 0;
    let conversationRelevance: number | null = null;
    const requestToken = ++requestRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setStreamingText(null);
    setKeyErrorProvider(null);
    try {
      const keys = await getAllApiKeys();
      // The request starts at the first user turn; assistant-led history is
      // kept only when a saved conversation genuinely begins with one.
      const firstUser = nextMessages.findIndex((message) => message.role === 'user');
      const history = firstUser > 0 ? nextMessages.slice(firstUser) : nextMessages;
      const lastUserText =
        ([...history].reverse().find((message) => message.role === 'user')?.text ?? '').trim();
      const memoryNotes = await loadMemory();
      const indexedDocuments = await loadIndexedDocuments();
      // loadChatSessions() is memoised, so the first message of a session
      // still sees every saved conversation for semantic retrieval.
      const sessionsForRetrieval = await loadChatSessions();
      const hasOlderConversation =
        history.length > 20 ||
        sessionsForRetrieval.some(
          (session) =>
            session.id !== activeSessionId &&
            (session.messages.length > 0 || Boolean(session.summary?.text)),
        );
      const retrievalQuery = buildRetrievalQuery(lastUserText, history.slice(0, -1));
      const hasQuery = lastUserText.length > 0;
      const hasSemanticSources =
        hasQuery &&
        (memoryNotes.length > 0 || indexedDocuments.length > 0 || hasOlderConversation);
      // One query embedding is shared by memory, conversation and document
      // retrieval; if Gemini is unavailable, each retriever uses lexical search.
      const retrievalStartedAt = Date.now();
      let queryVector: number[] | null = null;
      if (hasSemanticSources) {
        try {
          queryVector = compressEmbedding(
            await embedSearchQuery(retrievalQuery, controller.signal),
          );
        } catch (error) {
          if (!controller.signal.aborted) {
            recordIntelligenceIssue('Assistant query embedding', error);
          }
        }
      }
      // Memory, conversation and document retrieval are independent; run them
      // together against the same AbortSignal instead of one after another.
      const [memoryContext, conversationExcerpts, documentContext]: [
        string,
        RetrievedConversationExcerpt[],
        string,
      ] = hasQuery
        ? await Promise.all([
            retrieveRelevantMemories(
              memoryNotes,
              retrievalQuery,
              5,
              queryVector,
              controller.signal,
            ).catch((error) => {
              recordIntelligenceIssue('Memory retrieval', error);
              return '';
            }),
            retrieveConversationExcerpts({
              query: retrievalQuery,
              sessions: sessionsForRetrieval,
              activeSessionId,
              activeMessages: history,
              activeMessageOffset: firstUser > 0 ? firstUser : 0,
              limit: 4,
              queryVector,
              signal: controller.signal,
            }).catch((error) => {
              recordIntelligenceIssue('Conversation retrieval', error);
              return [];
            }),
            searchIndexedDocuments(
              retrievalQuery,
              4,
              queryVector,
              controller.signal,
            ).catch((error) => {
              recordIntelligenceIssue('Document retrieval', error);
              return '';
            }),
          ])
        : ['', [], ''];
      retrievalMs = Date.now() - retrievalStartedAt;
      const retrievedContext = formatConversationExcerpts(conversationExcerpts);
      memoryFacts = (memoryContext.match(/^- /gm) ?? []).length;
      conversationCount = conversationExcerpts.length;
      documentChunks = (documentContext.match(/\[Indexed document:/g) ?? []).length;
      if (conversationExcerpts.length > 0) {
        conversationRelevance =
          conversationExcerpts.reduce((sum, item) => sum + item.score, 0) /
          conversationExcerpts.length;
      }
      retrievedTokensEstimate = estimateTextTokens(
        [memoryContext, retrievedContext, documentContext].filter(Boolean).join('\n'),
      );
      let activeSummary = summary;
      let contextParts = optimizeContextParts({
        summary: activeSummary?.text,
        memory: memoryContext,
        retrieved: retrievedContext,
        documents: documentContext,
      });

      // Compression runs only when the complete Eeshara context budget reaches
      // 70%. The latest 20 messages are never included in a summary.
      const assessment = assessCompression(
        history,
        contextParts.summary,
        activeSummary?.coveredMessageCount ?? 0,
        [
          contextParts.memory,
          contextParts.retrieved,
          contextParts.documents,
        ].filter(Boolean).join('\n'),
      );
      if (assessment.shouldCompress) {
        try {
          const startIndex = Math.min(
            activeSummary?.coveredMessageCount ?? 0,
            assessment.protectedStart,
          );
          const olderMessages = history.slice(startIndex, assessment.protectedStart);
          const text = await generateConversationSummary({
            previousSummary: activeSummary?.text,
            messages: olderMessages,
            startIndex,
            keys,
            model: modelChoice,
            signal: controller.signal,
          });
          activeSummary = {
            version: (activeSummary?.version ?? 0) + 1,
            text,
            coveredMessageCount: assessment.protectedStart,
            createdAt: Date.now(),
            tokenCount: estimateTextTokens(text),
          };
          setSummary(activeSummary);
          contextParts = optimizeContextParts({
            summary: activeSummary.text,
            memory: memoryContext,
            retrieved: retrievedContext,
            documents: documentContext,
          });
        } catch (error) {
          // A failed checkpoint must not fail the user's chat turn. Keep the
          // previous valid summary and fall back to recent original messages.
          recordIntelligenceIssue('Conversation summary', error);
          toast('Could not compact chat history; continuing with saved messages.', 'warning');
        }
      }

      // Summarized source messages stay in storage. Only the checkpoint and
      // messages not yet covered by it are sent to the model.
      const unsummarized = activeSummary
        ? history.slice(Math.min(activeSummary.coveredMessageCount, history.length))
        : history;
      const promptHistory = buildFallbackHistory(unsummarized, contextParts.estimatedTokens, ({ protectedMessageCount, requiredTokens, availableTokens }) => {
        toast(`The latest ${protectedMessageCount} messages need about ${requiredTokens} tokens, above the ${availableTokens}-token history budget. They were preserved; this request may exceed the usual context limit.`, 'warning');
      });
      const turns = promptHistory.map((message) => ({
        role: message.role === 'user' ? ('user' as const) : ('assistant' as const),
        content: message.text,
      }));
      const promptContext = [
        contextParts.summary,
        contextParts.memory,
        contextParts.retrieved,
        contextParts.documents,
        ...turns.map((turn) => turn.content),
      ].filter(Boolean).join('\n');
      promptTokensEstimate = estimateTextTokens(promptContext);
      if (activeSummary && activeSummary.coveredMessageCount > 0) {
        const coveredMessages = history
          .slice(0, Math.min(activeSummary.coveredMessageCount, history.length))
          .map((message) => message.text)
          .join('\n');
        summarySavingsTokensEstimate = Math.max(
          0,
          estimateTextTokens(coveredMessages) - estimateTextTokens(activeSummary.text),
        );
      }
      const reply = await requestChatReply(turns, keys, prepared, {
        activeSessionId,
        model: modelChoice,
        conversationSummary: contextParts.summary,
        memoryContext: contextParts.memory,
        retrievedContext: contextParts.retrieved,
        documentContext: contextParts.documents,
        playMusic: playMusicFromChat,
        searchMusic: searchMusicFromChat,
        searchYouTube: searchYouTubeFromChat,
        getMusicState: getMusicStateFromPlayer,
        getCurrentTrack: () => player.getState().current,
        queueMusic: queueMusicFromChat,
        controlPlayback: controlPlaybackFromChat,
        getLibrary: getLibraryFromHost,
        updateLibrary: updateLibraryFromHost,
        managePlaylist: managePlaylistFromHost,
        playPlaylist: playPlaylistFromChat,
        mergePlaylists: mergePlaylistsFromChat,
        renameChat: renameChatFromHost,
        setSleepTimer: setSleepTimerFromChat,
        retrievedSources: [
          ...conversationExcerpts.map((excerpt) => ({
            title: `Saved chat: ${excerpt.title}`,
            kind: 'conversation' as const,
            id: `${excerpt.sessionId}:${excerpt.messageIndex}`,
          })),
          ...extractIndexedDocumentSources(documentContext),
        ],
        searchKnowledge: (query, limit) =>
          searchIndexedKnowledge(query, limit, controller.signal),
        attachments: prepared,
        signal: controller.signal,
        onToolStatus: (status) => {
          if (requestRef.current === requestToken) setToolStatus(status);
        },
        onTextDelta: (delta) => {
          if (requestRef.current !== requestToken) return;
          streamedText += delta;
          setStreamingText(streamedText);
          setToolStatus(null);
        },
        requestToolPermission: ({ label }) =>
          confirm({
            title: 'Allow this tool?',
            message: label,
            confirmLabel: 'Allow once',
            cancelLabel: 'Deny',
          }),
        createFile: async ({ name, format, content }) => {
          const mimeTypes = {
            txt: 'text/plain',
            md: 'text/markdown',
            csv: 'text/csv',
            json: 'application/json',
          } as const;
          const file = new ExpoFile(Paths.cache, `${name}.${format}`);
          file.create({ overwrite: true, intermediates: true });
          file.write(content);
          return {
            name: `${name}.${format}`,
            uri: file.uri,
            mimeType: mimeTypes[format],
            size: content.length,
          };
        },
        setReminder: async ({ title, at }) => {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const Notifications = require('expo-notifications') as {
            requestPermissionsAsync: () => Promise<{ status: string }>;
            scheduleNotificationAsync: (request: unknown) => Promise<string>;
            setNotificationHandler?: (handler: unknown) => void;
          };
          Notifications.setNotificationHandler?.({
            handleNotification: async () => ({
              shouldShowBanner: true,
              shouldShowList: true,
              shouldPlaySound: true,
              shouldSetBadge: false,
            }),
          });
          const permission = await Notifications.requestPermissionsAsync();
          if (permission.status !== 'granted') {
            throw new Error('Notification permission was denied.');
          }
          const id = await Notifications.scheduleNotificationAsync({
            content: { title: 'Eeshara reminder', body: title, sound: true },
            trigger: { type: 'date', date: new Date(at) },
          });
          return { id, title, at };
        },
        onProviderAttempt: ({ provider, model }) => {
          providerAttempts.push({ provider, model });
        },
        onKeySwitch: ({ provider, from, to, reason }) => {
          if (requestRef.current === requestToken) {
            const name = PROVIDERS.find((item) => item.id === provider)?.name ?? provider;
            toast(`${name} key ${from}: ${reason} — trying key ${to}`, 'warning');
          }
        },
      });
      if (requestRef.current !== requestToken) return;
      void recordIntelligenceMetric({
        success: true,
        durationMs: Date.now() - startedAt,
        retrievalMs,
        promptTokensEstimate,
        retrievedTokensEstimate,
        summarySavingsTokensEstimate,
        completionTokensEstimate: estimateTextTokens(reply.text),
        providerAttempts,
        model: reply.model,
        memoryFacts,
        conversationExcerpts: conversationCount,
        documentChunks,
        conversationRelevance,
        attachmentCount: prepared.length,
      });
      setStreamingText(null);
      if (regenerateIndex != null) {
        setMessages((previous) =>
          previous.map((message, index) => {
            if (index !== regenerateIndex || message.role !== 'bot') return message;
            const existing = message.variants ?? [message.text];
            const variants = [...existing, reply.text];
            return {
              ...message,
              text: reply.text,
              variants,
              variantIndex: variants.length - 1,
              kind: reply.kind,
              tools: reply.tools,
              sources: reply.sources,
              images: reply.images,
              files: reply.files,
              reminders: reply.reminders,
              feedback: undefined,
              interrupted: false,
              reveal: false,
            };
          }),
        );
      } else {
        setMessages((previous) => [
          ...previous,
          {
            role: 'bot',
            text: reply.text,
            kind: reply.kind,
            tools: reply.tools,
            sources: reply.sources,
            images: reply.images,
            files: reply.files,
            reminders: reply.reminders,
            variants: [reply.text],
            variantIndex: 0,
            reveal: streamedText.length === 0,
          },
        ]);
      }
      setLastModel(reply.model);

      // Automatic memory is opt-in and runs in the background every three
      // user turns. It never delays the current answer.
      const userTurnCount = nextMessages.filter((message) => message.role === 'user').length;
      if (userTurnCount >= 3 && userTurnCount % 3 === 0) {
        void (async () => {
          if (!(await loadAutoMemoryEnabled())) return;
          const memoryRevision = getMemoryRevision();
          const candidates = await extractMemoryCandidates({
            messages: nextMessages,
            keys,
            model: modelChoice,
          });
          // Recheck both the opt-in switch and revision after the network call:
          // disabling or clearing memory must win over an in-flight extraction.
          if (candidates.length > 0 && await loadAutoMemoryEnabled()) {
            await addAutomaticMemories(candidates, activeSessionId, memoryRevision);
          }
        })().catch((error) => {
          // Memory extraction is best-effort and must never affect chat replies.
          recordIntelligenceIssue('Automatic memory extraction', error);
        });
      }

      const spoken = reply.kind === 'notes' ? plainNotesReply(reply.text) : reply.text;
      AccessibilityInfo.announceForAccessibility(`Assistant: ${spoken.slice(0, 300)}`);
    } catch (error) {
      if (requestRef.current !== requestToken) return;
      void recordIntelligenceMetric({
        success: false,
        durationMs: Date.now() - startedAt,
        retrievalMs,
        promptTokensEstimate,
        retrievedTokensEstimate,
        summarySavingsTokensEstimate,
        completionTokensEstimate: 0,
        providerAttempts,
        memoryFacts,
        conversationExcerpts: conversationCount,
        documentChunks,
        conversationRelevance,
        attachmentCount: prepared.length,
        failureKind:
          error instanceof NoApiKeysError
            ? 'missing_api_key'
            : controller.signal.aborted
              ? 'cancelled'
              : 'request_error',
      });
      if (error instanceof NoApiKeysError) {
        setKeyErrorProvider(selectedModel.provider ?? requiredProviders[0] ?? 'gemini');
      }
      const rawMessage = error instanceof Error ? error.message : 'Something went wrong. Try again.';
      setStreamingText(null);
      // Text already reached the screen before the failure — keep it and mark
      // the reply as cut short rather than appending a second bubble.
      if (streamedText.trim()) {
        const partial = streamedText;
        setMessages((previous) =>
          regenerateIndex != null
            ? previous.map((message, index) =>
                index === regenerateIndex && message.role === 'bot'
                  ? { ...message, text: partial, interrupted: true }
                  : message,
              )
            : [
                ...previous,
                {
                  role: 'bot',
                  text: partial,
                  variants: [partial],
                  variantIndex: 0,
                  interrupted: true,
                },
              ],
        );
        if (!controller.signal.aborted) toast(rawMessage, 'error');
        AccessibilityInfo.announceForAccessibility(`Reply stopped: ${partial.slice(0, 300)}`);
        return;
      }
      if (regenerateIndex != null) {
        toast(rawMessage, 'error');
        return;
      }
      const message =
        error instanceof NoApiKeysError
          ? modelChoice === 'auto'
            ? 'I need a Gemini or FreeAI API key first. Add one above, then ask me again.'
            : `I need a ${keyProviderName} API key first. Add one above, then ask me again.`
          : `⚠️ ${rawMessage}`;
      setMessages((previous) => [...previous, { role: 'bot', text: message }]);
      AccessibilityInfo.announceForAccessibility(message);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (requestRef.current === requestToken) {
        setBusy(false);
        setToolStatus(null);
        setStreamingText(null);
      }
    }
  };

  // The composer's single submit path: gate, prepare files, append the user's
  // turn, then hand the whole log to the request runner.
  const submitChat = async (rawText: string, picked: DocumentPickerAsset[]) => {
    if (busy) return;
    // A new turn supersedes whatever the assistant was reading aloud. The
    // speech hook's onEnd also restores music it paused for the reading.
    speech.stop();
    const text = rawText.trim();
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
    lastAttachmentsRef.current = prepared;

    // ChatGPT-style turn: attachments and the caption travel in ONE user
    // message — images render as thumbnails, other files as name chips.
    const outgoing: ChatMessage[] = [
      {
        role: 'user' as const,
        text,
        attachments:
          prepared.length > 0
            ? prepared.map((file) => ({
                uri: file.uri,
                name: file.name,
                mimeType: file.mimeType ?? null,
                size: file.size,
              }))
            : undefined,
      },
    ];
    const nextMessages = [...messages, ...outgoing];
    setMessages(nextMessages);
    setDraft('');
    setPendingAttachments([]);

    await runChatRequest(nextMessages, prepared);
  };

  // Regenerate the last assistant reply as a new variant while keeping the
  // previous answer reachable through the variant arrows.
  const retryLastTurn = () => {
    if (busy) return;
    speech.stop();
    const lastIndex = messages.length - 1;
    const last = messages[lastIndex];
    if (!last || last.role !== 'bot') return;
    haptics.light();
    const history = messages.slice(0, lastIndex);
    void runChatRequest(history, lastAttachmentsRef.current, lastIndex);
  };

  const editUserMessage = (index: number, text: string) => {
    if (busy) return;
    const target = messages[index];
    if (!target || target.role !== 'user') return;
    speech.stop();
    haptics.light();
    setMessages(messages.slice(0, index));
    setDraft(text);
    setPendingAttachments([]);
    lastAttachmentsRef.current = [];
  };

  const changeVariant = (index: number, delta: number) => {
    if (busy) return;
    haptics.light();
    setMessages((previous) =>
      previous.map((message, itemIndex) => {
        if (itemIndex !== index || message.role !== 'bot') return message;
        const variants = message.variants ?? [message.text];
        const current = message.variantIndex ?? 0;
        const next = Math.min(Math.max(0, current + delta), variants.length - 1);
        if (next === current) return message;
        return {
          ...message,
          text: variants[next] ?? message.text,
          variantIndex: next,
        };
      }),
    );
  };

  const setMessageFeedback = (index: number, value: 'good' | 'bad') => {
    haptics.light();
    setMessages((previous) =>
      previous.map((message, itemIndex) =>
        itemIndex === index && message.role === 'bot'
          ? { ...message, feedback: message.feedback === value ? undefined : value }
          : message,
      ),
    );
  };

  const speakMessage = useCallback(
    (text: string, key: string) => {
      speech.toggle(key, text);
    },
    [speech],
  );

  // Upload tray: picked files are held in the composer so they can be reviewed
  // and removed before Send — nothing reaches the log on pick alone.
  // Attach sheet result: the sheet hands over raw picks (its scan and its
  // system-picker fallback both funnel here). Unusable types are filtered
  // with the same rules the send path enforces, and skips get one combined
  // note instead of two stacked toasts.
  const confirmAttachFiles = (picked: DocumentPickerAsset[]) => {
    if (picked.length === 0) return;
    const room = MAX_UPLOAD_FILES - pendingAttachments.length;
    if (room <= 0) {
      toast(`Up to ${MAX_UPLOAD_FILES} files at a time`);
      return;
    }
    const supported = picked.filter(isSupportedUpload);
    const accepted = supported.slice(0, room);
    if (accepted.length > 0) {
      haptics.light();
      setPendingAttachments((previous) => [...previous, ...accepted]);
    }
    const skipped = picked.length - supported.length;
    const overflow = supported.length - accepted.length;
    const notes: string[] = [];
    if (skipped > 0) {
      notes.push(
        `Skipped ${skipped} unsupported file${skipped === 1 ? '' : 's'} — images, PDFs and text only`,
      );
    }
    if (overflow > 0) {
      notes.push(`${overflow} more would exceed ${MAX_UPLOAD_FILES} files`);
    }
    if (notes.length > 0) {
      toast(notes.join(' · '), accepted.length === 0 ? 'error' : 'warning');
    }
  };

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((previous) => previous.filter((_, i) => i !== index));
  };

  // Once a reply finishes revealing, clear its transient flag so remounting the
  // bubble (e.g. scrolling far away and back) never replays the animation.
  const clearReplyReveal = useCallback(() => {
    setMessages((previous) => {
      if (!previous.some((message) => message.reveal)) return previous;
      return previous.map((message) =>
        message.reveal ? { ...message, reveal: false } : message,
      );
    });
  }, []);

  const lastMessage = messages[messages.length - 1];
  const canRetryLast =
    !busy && lastMessage !== undefined && lastMessage.role === 'bot';
  // History search is local: at most 30 sessions are ever persisted, so a
  // case-insensitive sweep of titles and message text is cheap. Deferring the
  // query keeps typing responsive while the list re-filters.
  const historyNeedle = normalizeText(deferredHistoryQuery.trim());
  const filteredSessions = useMemo(() => {
    if (!historyNeedle) return recentSessions;
    return recentSessions.filter(
      (session) =>
        normalizeText(session.title).includes(historyNeedle) ||
        session.messages.some((message) =>
          normalizeText(message.text).includes(historyNeedle),
        ),
    );
  }, [historyNeedle, recentSessions]);
  const pinnedSessions = useMemo(
    () => filteredSessions.filter((session) => session.pinned),
    [filteredSessions],
  );
  const sessionGroups = useMemo(
    () => groupSessionsByDate(filteredSessions.filter((session) => !session.pinned)),
    [filteredSessions],
  );

  const renderSessionRow = (session: ChatSession) => {
    const preview = sessionPreview(session, deferredHistoryQuery);
    const count = session.messages.length;
    return (
      <View key={session.id} style={styles.sessionRow}>
        {renamingId === session.id ? (
          <View style={styles.sessionRename}>
            <TextInput
              value={renameDraft}
              onChangeText={setRenameDraft}
              style={styles.sessionRenameInput}
              maxLength={44}
              autoFocus
              selectTextOnFocus
              returnKeyType="done"
              onSubmitEditing={() => void saveRename(session)}
              accessibilityLabel="Chat title"
            />
            <PressableScale
              onPress={() => void saveRename(session)}
              style={styles.sessionRenameAction}
              accessibilityRole="button"
              accessibilityLabel="Save chat name">
              <Text style={styles.sessionRenameSave}>Save</Text>
            </PressableScale>
            <PressableScale
              onPress={cancelRename}
              style={styles.sessionRenameAction}
              accessibilityRole="button"
              accessibilityLabel="Cancel renaming">
              <Text style={styles.sessionRenameCancel}>Cancel</Text>
            </PressableScale>
          </View>
        ) : (
          <>
            <PressableScale
              onPress={() => openChatSession(session)}
              haptic={false}
              style={[
                styles.sessionOpen,
                session.id === activeSessionId && styles.sessionOpenActive,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Open chat: ${session.title}.${
                session.pinned ? ' Pinned.' : ''
              } ${formatSessionAge(session.updatedAt)}.`}
              accessibilityHint={preview || undefined}>
              <View style={styles.sessionIcon}>
                <SymbolView
                  name={{
                    ios: 'bubble.left.fill',
                    android: 'chat_bubble',
                    web: 'chat_bubble',
                  }}
                  size={16}
                  tintColor={tc.accent}
                />
              </View>
              <View style={styles.sessionCopy}>
                <View style={styles.sessionTitleRow}>
                  {session.pinned ? (
                    <SymbolView
                      name={{ ios: 'pin.fill', android: 'push_pin', web: 'push_pin' }}
                      size={11}
                      tintColor={tc.accent}
                    />
                  ) : null}
                  <Text numberOfLines={1} style={styles.sessionTitle}>
                    {session.title}
                  </Text>
                </View>
                {preview ? (
                  <Text numberOfLines={1} style={styles.sessionPreview}>
                    {preview}
                  </Text>
                ) : null}
                <Text style={styles.sessionAge}>
                  {count} {count === 1 ? 'message' : 'messages'} ·{' '}
                  {formatSessionAge(session.updatedAt)}
                </Text>
              </View>
            </PressableScale>
            <TrackMenuButton
              trigger="tap"
              accessibilityLabel={`Chat options: ${session.title}`}
              options={[
                {
                  key: 'pin',
                  label: session.pinned ? 'Unpin' : 'Pin',
                  icon: session.pinned
                    ? { ios: 'pin.slash.fill', android: 'push_pin', web: 'push_pin' }
                    : { ios: 'pin.fill', android: 'push_pin', web: 'push_pin' },
                  onSelect: () => void togglePin(session),
                },
                {
                  key: 'rename',
                  label: 'Rename',
                  icon: { ios: 'pencil', android: 'edit', web: 'edit' },
                  onSelect: () => startRename(session),
                },
                {
                  key: 'duplicate',
                  label: 'Duplicate',
                  icon: {
                    ios: 'doc.on.doc',
                    android: 'content_copy',
                    web: 'content_copy',
                  },
                  onSelect: () => void duplicateChat(session),
                },
                {
                  key: 'share',
                  label: 'Share transcript',
                  icon: {
                    ios: 'square.and.arrow.up',
                    android: 'share',
                    web: 'share',
                  },
                  onSelect: () => void shareChat(session),
                },
                {
                  key: 'delete',
                  label: 'Delete',
                  icon: { ios: 'trash', android: 'delete', web: 'delete' },
                  tone: 'danger',
                  onSelect: () => void confirmDeleteChat(session),
                },
              ]}
            />
          </>
        )}
      </View>
    );
  };

  return (
    <>
      <TabScreen
        showMiniPlayer={false}
        contentStyle={{ paddingHorizontal: 0 }}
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
                accessibilityLabel="Open assistant drawer"
                accessibilityHint="Opens new chat, history, memory, persona, API keys and settings">
                <SymbolView
                  name={{ ios: 'line.3.horizontal', android: 'menu', web: 'menu' }}
                  size={22}
                  tintColor={tc.text}
                />
              </PressableScale>
              <Text numberOfLines={1} style={styles.title} accessibilityRole="header">
                Assistant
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
        <View style={styles.chatWrap}>
          {needsKey && (
            <PressableScale
              onPress={() => router.push('/api-keys')}
              style={styles.addKey}
              accessibilityRole="button"
              accessibilityLabel={`Add a ${keyProviderName} API key`}>
              <View style={styles.addKeyHead}>
                <SymbolView
                  name={{ ios: 'key.fill', android: 'key', web: 'key' }}
                  size={16}
                  tintColor={tc.accent}
                />
                <Text style={styles.addKeyLabel}>{keyProviderName} key needed</Text>
                <SymbolView
                  name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                  size={14}
                  tintColor={tc.textSecondary}
                />
              </View>
              <Text style={styles.addKeyBody}>
                {modelChoice === 'auto' && pendingAttachments.length > 0
                  ? 'File attachments need a Gemini key. Add one above, or remove the files.'
                  : modelChoice === 'auto'
                    ? 'Auto uses Gemini or FreeAI for chat. Add a key above to start chatting.'
                    : `Chat uses ${keyProviderName} for this model. Add a key, or switch models above.`}
              </Text>
            </PressableScale>
          )}
          {!IS_WEB && (voice.starting || voice.recording || voice.transcribing) && (
            <VoiceStatusCard
              starting={voice.starting}
              recording={voice.recording}
              transcribing={voice.transcribing}
              durationMs={voice.durationMs}
              onStop={() => void voice.stop()}
            />
          )}
          <ChatPanel
            messages={messages}
            onSend={(text) => void submitChat(text, pendingAttachments)}
            draft={draft}
            onDraftChange={setDraft}
            loading={busy}
            onAttach={() => setAttachSheetVisible(true)}
            onMicPress={() => void handleVoicePress()}
            micActive={voice.starting || voice.recording || voice.transcribing}
            onLivePress={() => router.push('/live')}
            onCopyMessage={copyMessage}
            onRegenerate={retryLastTurn}
            onStop={stopCurrentReply}
            onEditMessage={editUserMessage}
            onSpeakMessage={speakMessage}
            speakingKey={speech.activeKey}
            onFeedback={setMessageFeedback}
            onVariantChange={changeVariant}
            streamingText={streamingText}
            onReplyRevealDone={clearReplyReveal}
            canRetryLast={canRetryLast}
            thinkingModel={thinkingModelName}
            thinkingStatus={toolStatus}
            disabled={busy || voice.recording || voice.transcribing}
            footerTop={
              <View>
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
                                tintColor={tc.textSecondary}
                              />
                              <Text numberOfLines={2} style={styles.attachmentName}>
                                {file.name}
                              </Text>
                            </View>
                          )}
                          <PressableScale
                            onPress={() => removePendingAttachment(index)}
                            haptic={false}
                            hitSlop={8}
                            style={styles.attachmentRemove}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${file.name}`}>
                            <SymbolView
                              name={{ ios: 'xmark', android: 'close', web: 'close' }}
                              size={14}
                              tintColor={tc.text}
                            />
                          </PressableScale>
                        </View>
                      );
                    })}
                  </ScrollView>
                )}
                <NowPlayingBubble inline />
              </View>
            }
          />
        </View>
      </TabScreen>

      <AssistantDrawer
        visible={sheetVisible}
        onClose={closeChatSheet}
        onNewChat={startNewChat}
        onOpenPage={openSidebarPage}
        sessions={recentSessions}
        filteredSessions={filteredSessions}
        pinnedSessions={pinnedSessions}
        sessionGroups={sessionGroups}
        historyQuery={historyQuery}
        onHistoryQueryChange={setHistoryQuery}
        historyNeedle={historyNeedle}
        renderSessionRow={renderSessionRow}
      />

      <FilePickSheet
        visible={attachSheetVisible}
        onClose={() => setAttachSheetVisible(false)}
        multiple
        confirmLabel="Attach"
        onConfirm={confirmAttachFiles}
      />
    </>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingBottom: spacing.xs,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  headerButton: {
    width: control.touch,
    height: control.touch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  title: {
    ...type.screenTitle,
    color: c.text,
  },
  chatWrap: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  attachmentRow: {
    flexGrow: 0,
    marginBottom: spacing.xs,
  },
  attachmentRowContent: {
    gap: spacing.xs,
    paddingTop: 6,
    paddingHorizontal: spacing.md,
  },
  attachmentChip: {
    width: 72,
    height: 72,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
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
    color: c.textSecondary,
    textAlign: 'center',
  },
  attachmentRemove: {
    position: 'absolute',
    top: -8,
    right: -8,
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addKey: {
    gap: spacing.xs,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    // Neutral surface with an accent icon, not a full accent card: the banner
    // has to be seen, but it should not outshout the conversation below it.
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  addKeyHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  addKeyLabel: {
    ...type.bodyMedium,
    color: c.accent,
    flex: 1,
  },
  addKeyBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  sheetHead: {
    gap: 2,
  },
  sheetTitle: {
    ...type.title,
    color: c.text,
  },
  sheetCaption: {
    ...type.bodySm,
    color: c.textSecondary,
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
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  sheetActionIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
  },
  sheetActionLabel: {
    ...type.bodyMedium,
    color: c.text,
    flexShrink: 1,
  },
  sheetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.hairlineSoft,
  },
  sheetSection: {
    ...type.label,
    color: c.textSecondary,
    textTransform: 'uppercase',
  },
  historyHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  historyCount: {
    ...type.micro,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  historySearch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  historyInput: {
    ...type.body,
    flex: 1,
    minWidth: 0,
    color: c.text,
    paddingVertical: 8,
    paddingHorizontal: 0,
  },
  historyClear: {
    width: 32,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  historyEmptyAction: {
    ...type.bodyMedium,
    color: c.accent,
  },
  sessionGroup: {
    gap: 2,
  },
  sessionGroupLabel: {
    ...type.micro,
    color: c.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  sheetEmpty: {
    ...type.bodySm,
    color: c.textSecondary,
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
    backgroundColor: c.accentFaint,
  },
  sessionIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
  },
  sessionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sessionTitle: {
    ...type.bodyMedium,
    color: c.text,
    flexShrink: 1,
  },
  sessionPreview: {
    ...type.micro,
    color: c.textSecondary,
  },
  sessionRename: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 48,
    paddingLeft: spacing.sm,
  },
  sessionRenameInput: {
    flex: 1,
    minWidth: 0,
    ...type.body,
    color: c.text,
    paddingVertical: 8,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  sessionRenameAction: {
    minHeight: 44,
    paddingHorizontal: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionRenameSave: {
    ...type.bodyMedium,
    color: c.accent,
  },
  sessionRenameCancel: {
    ...type.bodyMedium,
    color: c.textSecondary,
  },
  sessionCopy: {
    flex: 1,
    gap: 1,
  },
  sessionAge: {
    ...type.micro,
    color: c.textSecondary,
  },
});
