import * as Clipboard from 'expo-clipboard';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as WebBrowser from 'expo-web-browser';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import {
  AccessibilityInfo,
  Dimensions,
  Keyboard,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
  type ChatSource,
  type ChatToolStatus,
} from '@/api/chat-ai';
import { isAttachableMime, prepareChatAttachment } from '@/api/chat-attachments';
import { resolveMusicLink } from '@/api/music-link';
import type { Track } from '@/api/types';
import { IS_WEB } from '@/api/web-proxy';
import { searchYouTube } from '@/api/youtube';
import { AnimatedSheet } from '@/components/animated-sheet';
import { MarkdownText } from '@/components/markdown-text';
import { ModelPicker } from '@/components/model-picker';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { useToast } from '@/components/toast';
import { TrackMenuButton } from '@/components/track-menu-button';
import {
    fonts,
    layout,
    motion,
    opacity,
    radius,
    shadow,
    spacing,
    type,
} from '@/constants/tokens';
import { runSearch } from '@/hooks/use-track-search';
import { fetchPlaylistTracks } from '@/hooks/use-playlist-tracks';
import { useSpeech } from '@/hooks/use-speech';
import { useVoiceInput } from '@/hooks/use-voice-input';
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
  setChatSessionPinned,
  type ChatSession,
  type ChatSessionMessage,
} from '@/state/chat-sessions';
import { useDownloadsActions, useDownloadsShelf } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import {
  NVIDIA_MODEL_ID,
  loadChatModel,
  saveChatModel,
  type ChatModelId,
} from '@/state/model-choice';
import { usePlayStats } from '@/state/play-stats';
import { usePlayerActions } from '@/state/player';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { fileExtension, fileKind, listChatAttachableFiles, type RecentFile } from '@/state/recent-files';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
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

/** Chat composer: drafts grow to five lines, then the field scrolls. */
const CHAT_INPUT_LINE_HEIGHT = 22;
const CHAT_INPUT_LINES = 5;
const CHAT_INPUT_MAX_HEIGHT = CHAT_INPUT_LINE_HEIGHT * CHAT_INPUT_LINES + 20;
const CHAT_INPUT_MIN_HEIGHT = 44;

/**
 * Example prompts the composer's typewriter placeholder cycles through
 * (translated from the 21st.dev liquid-glass PromptComposer).
 */
const COMPOSER_PROMPTS = [
  'Play retro Ilaiyaraaja for a rainy evening…',
  'Build me a 45-minute workout mix, Telugu bangers only…',
  'Queue lo-fi beats for a late-night study session…',
  'What is trending in Telugu indie right now?',
];

/** One pick can carry up to seven attachments. */
const MAX_UPLOAD_FILES = 7;

/** "https://www.example.com/page" → "example.com" for the reading status row. */
function formatHost(url: string): string {
  const match = /^https?:\/\/([^/]+)/i.exec(url);
  return match ? match[1].replace(/^www\./i, '') : url;
}

/**
 * Fallback line count for the composer height while the mirror Text has not
 * reported (some Android builds skip onTextLayout lines). Assumes ~30
 * characters per wrapped line at the field's width — erring taller rather
 * than clipping the draft.
 */
function estimateDraftLines(text: string): number {
  return text
    .split('\n')
    .reduce((total, segment) => total + Math.max(1, Math.ceil(segment.length / 30)), 0);
}

/** Extensions accepted as a fallback when a picker reports no mime type. */
const UPLOAD_EXTENSIONS = new Set([
  'txt',
  'md',
  'csv',
  'log',
  'json',
  'xml',
  'js',
  'jsx',
  'ts',
  'tsx',
  'yml',
  'yaml',
  'html',
  'css',
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'heic',
  'heif',
  'bmp',
]);

/**
 * Files the chat can actually send: text-like files, images and PDFs —
 * mirroring the rules prepareChatAttachment enforces on send. MIUI pickers
 * often report an empty mime, so the extension gets a final say.
 */
function isSupportedUpload(asset: DocumentPickerAsset): boolean {
  const mime = (asset.mimeType ?? '').toLowerCase();
  if (isAttachableMime(mime)) return true;
  const name = asset.name ?? '';
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  return ext !== '' && UPLOAD_EXTENSIONS.has(ext);
}

/** SAF folder URI the chat picker opens in — the phone's Downloads folder. */
const CHAT_PICKER_START_URI =
  'content://com.android.externalstorage.documents/document/primary:Download';

/**
 * Mime types for the extension-based picker results. SAF content URIs carry
 * no mime type, so it is derived from the extension — and these values are
 * exactly what prepareChatAttachment accepts on send.
 */
const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/csv',
  log: 'text/plain',
  json: 'application/json',
  xml: 'application/xml',
  js: 'application/javascript',
  jsx: 'text/plain',
  ts: 'text/plain',
  tsx: 'text/plain',
  yml: 'text/plain',
  yaml: 'text/plain',
  html: 'text/html',
  css: 'text/css',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
};

/**
 * Converts a picker-returned File into the asset shape the rest of the chat
 * pipeline already consumes (tray chips, send preparation).
 */
function fileToChatAsset(file: File): DocumentPickerAsset {
  const raw = decodeURIComponent(file.uri).split('?')[0];
  const name = raw.slice(raw.lastIndexOf('/') + 1) || 'file';
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  return {
    uri: file.uri,
    name,
    mimeType: ext !== '' ? MIME_BY_EXT[ext] : undefined,
    size: typeof file.size === 'number' ? file.size : undefined,
    // SAF picks carry no timestamp; nothing downstream reads this.
    lastModified: 0,
  };
}

/** The chat's in-app attach sheet shows files grouped under these chips. */
type AttachKindFilter = 'all' | 'pdf' | 'doc' | 'sheet' | 'text' | 'image';
const ATTACH_KIND_LABEL: Record<AttachKindFilter, string> = {
  all: 'All',
  pdf: 'PDF',
  doc: 'Docs',
  sheet: 'Sheets',
  text: 'Text',
  image: 'Images',
};
const ATTACH_KINDS = Object.keys(ATTACH_KIND_LABEL) as AttachKindFilter[];

function attachMatchesKind(file: RecentFile, filter: AttachKindFilter): boolean {
  const kind = fileKind(file.name, file.mimeType);
  if (filter === 'all') return true;
  if (filter === 'doc') return kind === 'word' || kind === 'slides';
  return kind === filter;
}

/** Short badge text for a file row, e.g. "PDF" or "DOC". */
function attachBadgeText(name: string): string {
  const ext = fileExtension(name);
  if (ext === 'pdf') return 'PDF';
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return 'DOC';
  if (['ppt', 'pptx', 'odp'].includes(ext)) return 'SLIDE';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return 'XLS';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp'].includes(ext)) return 'IMG';
  if (ext !== '') return ext.slice(0, 4).toUpperCase();
  return 'FILE';
}

function formatBytesSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The mime a scanned file should travel with. MediaStore often reports a
 * blank or octet-stream mime for documents, and the extension map knows
 * better — these values are exactly what the send path validates against.
 */
function chatAssetMime(file: RecentFile): string | undefined {
  const raw = (file.mimeType ?? '').toLowerCase();
  if (raw && raw !== 'application/octet-stream') return raw;
  const ext = fileExtension(file.name);
  return ext !== '' ? MIME_BY_EXT[ext] : undefined;
}

/** Scanned file → the asset shape the chat pipeline consumes. */
function recentFileToAsset(file: RecentFile): DocumentPickerAsset {
  return {
    uri: file.uri,
    name: file.name,
    mimeType: chatAssetMime(file),
    size: file.size,
    lastModified: file.modifiedAt,
  };
}

/**
 * Failed turns are stored as a leading ⚠️ line, so an old error still reads as
 * an error after a reload. Returns the human part without the emoji.
 */
function chatErrorDetail(message: ChatMessage): string | null {
  if (message.role !== 'bot') return null;
  const match = /^⚠️\s*([\s\S]+)$/.exec(message.text);
  return match?.[1]?.trim() || null;
}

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
  if (track.source === 'youtube' && track.videoId) {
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

function formatVoiceDuration(ms: number): string {
  const seconds = Math.min(60, Math.max(0, Math.floor(ms / 1000)));
  return `0:${String(seconds).padStart(2, '0')}`;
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
  if (status.kind === 'library') {
    const labels: Record<string, string> = {
      overview: 'Reading your library…',
      playlists: 'Reading your playlists…',
      favorites: 'Reading your favorites…',
      downloads: 'Reading your downloads…',
      history: 'Reading your listening history…',
      top: 'Reading your most-played songs…',
      stats: 'Reading your listening stats…',
    };
    return labels[status.section] ?? 'Reading your library…';
  }
  if (status.kind === 'update') {
    const labels: Record<string, string> = {
      favorite: 'Adding to favorites…',
      unfavorite: 'Removing from favorites…',
      download: 'Saving for offline…',
      remove_download: 'Removing the download…',
    };
    return labels[status.action] ?? 'Updating your library…';
  }
  if (status.kind === 'playlist') {
    const title = status.title ? `“${status.title}”` : 'the playlist';
    const labels: Record<string, string> = {
      create: 'Creating a playlist…',
      rename: `Renaming ${title}…`,
      delete: `Deleting ${title}…`,
      add_tracks: `Adding songs to ${title}…`,
      remove_track: `Removing a song from ${title}…`,
    };
    return labels[status.action] ?? 'Editing your playlist…';
  }
  if (status.kind === 'chat') {
    return status.title
      ? `Renaming this chat to “${status.title}”…`
      : 'Renaming this chat…';
  }
  if (status.kind === 'playlist_play') {
    return status.title ? `Playing “${status.title}”…` : 'Playing your playlist…';
  }
  if (status.kind === 'playlist_merge') {
    const names = status.names ?? [];
    return names.length > 0
      ? `Combining ${names.length} playlists…`
      : 'Combining your playlists…';
  }
  if (status.kind === 'sleep') {
    if (status.action === 'set') {
      return status.minutes
        ? `Setting the sleep timer for ${status.minutes} minutes…`
        : 'Setting the sleep timer…';
    }
    return status.action === 'end_of_track'
      ? 'Stopping after this song…'
      : 'Clearing the sleep timer…';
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
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <PressableScale
      onPress={onPress}
      style={styles.sheetAction}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <View style={styles.sheetActionIcon}>
        <SymbolView name={icon} size={16} tintColor={tc.accent} />
      </View>
      <Text style={styles.sheetActionLabel}>{label}</Text>
    </PressableScale>
  );
}

/** One dot of the pending-reply pulse; the phase keeps the three out of sync. */
function TypingDot({ progress, phase }: { progress: SharedValue<number>; phase: number }) {
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const dotStyle = useAnimatedStyle(() => {
    if (reduceMotion) return { opacity: opacity.muted };
    const lift = Math.sin(((progress.value + phase) % 1) * Math.PI);
    return {
      opacity: 0.3 + lift * 0.7,
      transform: [{ translateY: -lift * 3 }],
    };
  });
  return <Animated.View style={[styles.typingDot, dotStyle]} />;
}

/** Three breathing dots while the assistant works — quieter than a spinner. */
function TypingDots() {
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) return;
    progress.value = withRepeat(
      withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }),
      -1,
      false,
    );
    return () => cancelAnimation(progress);
  }, [progress, reduceMotion]);

  return (
    <View
      style={styles.typingDots}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <TypingDot progress={progress} phase={0} />
      <TypingDot progress={progress} phase={0.33} />
      <TypingDot progress={progress} phase={0.66} />
    </View>
  );
}

/** Quiet text action under a reply. 32pt visual, 44pt effective target. */
function TranscriptAction({
  label,
  icon,
  onPress,
  accent = false,
  accessibilityHint,
}: {
  label: string;
  icon: ComponentProps<typeof SymbolView>['name'];
  onPress: () => void;
  accent?: boolean;
  accessibilityHint?: string;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <PressableScale
      onPress={onPress}
      haptic={false}
      hitSlop={6}
      style={[styles.msgAction, accent && styles.msgActionAccent]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}>
      <SymbolView
        name={icon}
        size={12}
        tintColor={accent ? tc.accent : tc.textSecondary}
      />
      <Text style={[styles.msgActionLabel, accent && styles.msgActionLabelAccent]}>
        {label}
      </Text>
    </PressableScale>
  );
}

/** Tappable pages behind a web answer, opened in the in-app browser. */
function SourceCards({
  sources,
  onOpen,
}: {
  sources: ChatSource[];
  onOpen: (source: ChatSource) => void;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.sourceList}>
      <Text style={styles.sourceHeading}>Sources</Text>
      {sources.map((source) => (
        <PressableScale
          key={source.url}
          onPress={() => onOpen(source)}
          haptic={false}
          style={styles.sourceCard}
          accessibilityRole="link"
          accessibilityLabel={`Open source: ${source.title}`}
          accessibilityHint={formatHost(source.url)}>
          <View style={styles.sourceBody}>
            <Text numberOfLines={1} style={styles.sourceTitle}>
              {source.title}
            </Text>
            <Text numberOfLines={1} style={styles.sourceHost}>
              {formatHost(source.url)}
            </Text>
          </View>
          <SymbolView
            name={{ ios: 'arrow.up.right', android: 'open_in_new', web: 'open_in_new' }}
            size={13}
            tintColor={tc.textSecondary}
          />
        </PressableScale>
      ))}
    </View>
  );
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
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<ChatMessage[]>([CHAT_WELCOME]);
  // True while a provider request is in flight — drives the typing row and
  // blocks a second send until the reply lands.
  const [busy, setBusy] = useState(false);
  // The tool the assistant is currently running, if any.
  const [toolStatus, setToolStatus] = useState<ChatToolStatus | null>(null);
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // Attachments from the latest turn, kept so Retry can resend the same files
  // without asking the user to pick them again.
  const lastAttachmentsRef = useRef<ChatAttachment[]>([]);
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
  // Focus is a plain border-colour state now. The animated glass glow and the
  // breathing send halo were cut to keep the box simple — extra Reanimated
  // layers that re-rendered on every keystroke and added nothing the colour
  // change doesn't say.
  const [composerFocused, setComposerFocused] = useState(false);
  const composerMotion = useReducedMotion();

  const handleComposerFocus = () => setComposerFocused(true);
  const handleComposerBlur = () => setComposerFocused(false);
  // Android (new architecture) never populates contentSizeHeight on
  // onContentSizeChange, and Yoga's own auto-measure collapses the multiline
  // field back to one line on every keystroke. So the draft is measured in
  // JS: an invisible mirror Text wraps exactly like the field, and its line
  // count sets the height (1..5 lines, then the field scrolls internally).
  const [composerLines, setComposerLines] = useState(1);
  // Some Android builds never populate onTextLayout lines; until the mirror
  // proves it reports, the height falls back to a wrap estimate so a pasted
  // paragraph opens the box instead of pinning it to one line.
  const [mirrorSeen, setMirrorSeen] = useState(false);
  const draftLines = useMemo(() => {
    if (draft.length === 0) return 1;
    if (mirrorSeen) return composerLines;
    return Math.max(composerLines, estimateDraftLines(draft));
  }, [composerLines, draft, mirrorSeen]);
  const composerHeightStyle = useMemo(() => {
    const height = Math.min(
      Math.max(draftLines * CHAT_INPUT_LINE_HEIGHT + 20, CHAT_INPUT_MIN_HEIGHT),
      CHAT_INPUT_MAX_HEIGHT,
    );
    return { height };
  }, [draftLines]);
  const handleMirrorLines = (event: { nativeEvent: { lines?: unknown[] } }) => {
    const lines = event.nativeEvent.lines?.length ?? 0;
    if (lines > 0) {
      setMirrorSeen(true);
      setComposerLines(lines);
    }
  };
  const [modelChoice, setModelChoice] = useState<ChatModelId>('auto');
  const [lastModel, setLastModel] = useState<ChatModelId | null>(null);
  const [apiKeys, setApiKeys] = useState<ProviderKeys | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<DocumentPickerAsset[]>([]);
  // In-app attach sheet: the phone's own file scan instead of the system
  // picker, whose MIUI "Recent" view hides most files.
  const [attachSheetVisible, setAttachSheetVisible] = useState(false);
  const [attachFiles, setAttachFiles] = useState<RecentFile[]>([]);
  const [attachLoading, setAttachLoading] = useState(false);
  const [attachQuery, setAttachQuery] = useState('');
  const [attachKind, setAttachKind] = useState<AttachKindFilter>('all');
  const [attachPicked, setAttachPicked] = useState<Set<string>>(new Set());
  const attachFiltered = useMemo(() => {
    const query = attachQuery.trim().toLowerCase();
    return attachFiles.filter(
      (file) =>
        attachMatchesKind(file, attachKind) &&
        (query === '' || file.name.toLowerCase().includes(query)),
    );
  }, [attachFiles, attachQuery, attachKind]);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const logRef = useRef<ScrollView | null>(null);
  // Auto-follow: new content sticks to the bottom only while the reader is
  // already there. Scrolling up pauses follow and surfaces the jump button.
  const atBottomRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);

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

  // Copy a cleaned version of the source text — markup stripped so the
  // clipboard reads clean, while links and list markers stay useful when
  // the reply is pasted somewhere else.
  const copyMessage = async (text: string) => {
    try {
      await Clipboard.setStringAsync(markupToPlainText(text));
      haptics.light();
      toast('Copied to clipboard');
    } catch {
      toast('That text could not be copied.', 'error');
    }
  };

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
    const derivedTitle =
      firstUser.text.split('\n')[0].replace(/^📎\s*/, '').trim().slice(0, 44) ||
      firstUser.attachments?.[0]?.name ||
      'New chat';
    const title = renamedTitlesRef.current.get(activeSessionId) ?? derivedTitle;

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
    speech.stop();
    lastAttachmentsRef.current = [];
    setActiveSessionId(createChatSessionId());
    setMessages([CHAT_WELCOME]);
    setDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setNeedsKey(false);
    atBottomRef.current = true;
    setShowScrollDown(false);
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

  const openSidebarPage = (path: '/memory' | '/persona' | '/api-keys') => {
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
    setDraft('');
    setPendingAttachments([]);
    setLastModel(null);
    setNeedsKey(false);
    closeChatSheet();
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
    const sessions = await saveChatSession({ ...session, title });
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
    const sessions = await saveChatSession(copy);
    setRecentSessions(sessions);
    toast('Chat duplicated');
  };

  const togglePin = async (session: ChatSession) => {
    haptics.light();
    const sessions = await setChatSessionPinned(session.id, !session.pinned);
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
    const sessions = await saveChatSession({
      id: activeSessionId,
      title,
      messages,
      updatedAt: Date.now(),
    });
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

  // Open a cited page without leaving the app.
  const openSource = async (source: ChatSource) => {
    haptics.light();
    try {
      await WebBrowser.openBrowserAsync(source.url);
    } catch {
      toast('That link could not be opened.', 'error');
    }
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
  // Flash-Lite, and the header picker can pin NVIDIA's text-only model instead.
  // Failures land as a bot line so the log never hangs on a dead request.
  const runChatRequest = async (
    nextMessages: ChatMessage[],
    prepared: ChatAttachment[],
  ) => {
    const requestToken = ++requestRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setNeedsKey(false);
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
        getLibrary: getLibraryFromHost,
        updateLibrary: updateLibraryFromHost,
        managePlaylist: managePlaylistFromHost,
        playPlaylist: playPlaylistFromChat,
        mergePlaylists: mergePlaylistsFromChat,
        renameChat: renameChatFromHost,
        setSleepTimer: setSleepTimerFromChat,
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
      setMessages((previous) => [
        ...previous,
        {
          role: 'bot',
          text: reply.text,
          kind: reply.kind,
          tools: reply.tools,
          sources: reply.sources,
        },
      ]);
      setLastModel(reply.model);
      const spoken = reply.kind === 'notes' ? plainNotesReply(reply.text) : reply.text;
      AccessibilityInfo.announceForAccessibility(`Assistant: ${spoken.slice(0, 300)}`);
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

  // The composer's single submit path: gate, prepare files, append the user's
  // turn, then hand the whole log to the request runner.
  const submitChat = async (rawText: string, picked: DocumentPickerAsset[]) => {
    if (busy) return;
    // A new turn supersedes whatever the assistant was reading aloud. The
    // speech hook's onEnd also restores music it paused for the reading.
    speech.stop();
    atBottomRef.current = true;
    setShowScrollDown(false);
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

  const sendChat = async () => {
    await submitChat(draft, pendingAttachments);
  };

  // A failed turn leaves a trailing ⚠️ line. Drop that line and replay the same
  // history instead of repeating the user's message in the log.
  const retryLastTurn = () => {
    if (busy) return;
    speech.stop();
    const last = messages[messages.length - 1];
    if (!last || !chatErrorDetail(last)) return;
    haptics.light();
    const trimmed = messages.slice(0, -1);
    setMessages(trimmed);
    void runChatRequest(trimmed, lastAttachmentsRef.current);
  };

  // Upload tray: picked files are held in the composer so they can be reviewed
  // and removed before Send — nothing reaches the log on pick alone.
  // Attach sheet: opens the phone's scanned file list (WhatsApp, Downloads,
  // everywhere the Files tab looks) — tap files to queue them, Attach to move
  // them into the composer tray. Nothing reaches the log here either.
  const openAttachSheet = async () => {
    setAttachSheetVisible(true);
    setAttachPicked(new Set());
    setAttachLoading(true);
    try {
      const files = await listChatAttachableFiles(1000);
      files.sort((a, b) => b.modifiedAt - a.modifiedAt);
      setAttachFiles(files);
    } catch {
      setAttachFiles([]);
    } finally {
      setAttachLoading(false);
    }
  };

  const toggleAttachFile = (file: RecentFile) => {
    if (!isSupportedUpload(recentFileToAsset(file))) return;
    const room = MAX_UPLOAD_FILES - pendingAttachments.length - attachPicked.size;
    if (room <= 0 && !attachPicked.has(file.uri)) {
      toast(`Up to ${MAX_UPLOAD_FILES} files at a time`);
      return;
    }
    setAttachPicked((previous) => {
      const next = new Set(previous);
      if (next.has(file.uri)) next.delete(file.uri);
      else next.add(file.uri);
      return next;
    });
  };

  const confirmAttachFiles = () => {
    const chosen = attachFiles.filter((file) => attachPicked.has(file.uri));
    const supported = chosen
      .map(recentFileToAsset)
      .filter(isSupportedUpload);
    const room = MAX_UPLOAD_FILES - pendingAttachments.length;
    const accepted = supported.slice(0, room);
    if (accepted.length > 0) {
      haptics.light();
      setPendingAttachments((previous) => [...previous, ...accepted]);
    }
    setAttachPicked(new Set());
    setAttachSheetVisible(false);
  };

  // Escape hatch for files the scan missed (Drive, freshly copied files):
  // the system document picker, which also starts in Downloads.
  const handleSystemPickerUpload = async () => {
    setAttachSheetVisible(false);
    try {
      // Opens directly inside the Downloads folder (SAF initialUri) with
      // every file type visible. MIUI's "Recent" view hides ordinary
      // Download files, so the picker starts where the user's files actually
      // are; the drawer still reaches any other folder. Files are checked
      // here afterwards — the same rules the send path enforces.
      const result = await File.pickFileAsync({
        initialUri: CHAT_PICKER_START_URI,
        mimeTypes: '*/*',
        multipleFiles: true,
      });
      if (result.canceled) return;
      const picked = result.result.map(fileToChatAsset);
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
      // One combined note instead of two stacked toasts: skipped types and
      // the per-pick cap are separate reasons and only the last toast shows.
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
    } catch {
      toast('The file picker could not be opened.', 'error');
    }
  };

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((previous) => previous.filter((_, i) => i !== index));
  };

  // A send tap while busy or empty was a silent no-op; gate it visually and
  // hand the state to the screen reader too.
  const canSend =
    !busy &&
    !voice.starting &&
    !voice.recording &&
    !voice.transcribing &&
    (draft.trim().length > 0 || pendingAttachments.length > 0);
  const lastMessage = messages[messages.length - 1];
  const canRetryLast =
    !busy && lastMessage !== undefined && chatErrorDetail(lastMessage) !== null;
  const keyboardLift =
    kbHeight > 0
      ? Math.max(0, kbHeight - (layout.tabBar + insets.bottom))
      : 0;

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
                accessibilityLabel="Open assistant menu"
                accessibilityHint="Opens chat history, memory, persona and API keys">
                <SymbolView
                  name={{ ios: 'line.3.horizontal', android: 'menu', web: 'menu' }}
                  size={22}
                  tintColor={tc.text}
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
              {messages.map((message, index) => {
                const error = chatErrorDetail(message);
                const isLatest = index === messages.length - 1;
                // The greeting is UI, not a reply — no Copy control under it,
                // whether it is shown fresh or restored with a saved chat.
                const isGreeting = message.role === 'bot' && message.text === CHAT_WELCOME.text;
                const showActions = message.role === 'bot' && !isGreeting;
                const notesParts =
                  message.kind === 'notes' ? splitNotesReply(message.text) : null;
                // Combined user bubble: images become thumbnails, everything
                // else renders as a name chip above the caption text.
                const userAttachments =
                  message.role === 'user' ? (message.attachments ?? []) : [];
                const userImages = userAttachments.filter((file) =>
                  (file.mimeType ?? '').startsWith('image/'),
                );
                const userFiles = userAttachments.filter(
                  (file) => !(file.mimeType ?? '').startsWith('image/'),
                );
                const messageKey = `message-${index}`;
                const speakingThis = speech.activeKey === messageKey;
                const speechText =
                  message.kind === 'notes' ? plainNotesReply(message.text) : message.text;
                const toggleSpeech = () => {
                  if (speakingThis) speech.stop();
                  else void speech.speak(messageKey, speechText);
                };
                return (
                  <Animated.View
                    key={index}
                    entering={isLatest ? FadeInDown.duration(motion.entrance) : undefined}
                    style={[styles.msgRow, message.role === 'user' && styles.msgRowUser]}>
                    <View
                      style={[
                        styles.msgBubble,
                        message.role === 'user' && styles.msgBubbleUser,
                        message.kind === 'notes' && styles.msgBubbleNotes,
                      ]}>
                      {message.role === 'user' ? (
                        <View style={styles.userContent}>
                          {userImages.length > 0 && (
                            <View style={styles.msgImages}>
                              {userImages.map((image, imageIndex) => (
                                <Image
                                  key={`image-${index}-${imageIndex}`}
                                  source={{ uri: image.uri }}
                                  style={styles.msgImage}
                                  contentFit="cover"
                                />
                              ))}
                            </View>
                          )}
                          {userFiles.map((file, fileIndex) => (
                            <View key={`file-${index}-${fileIndex}`} style={styles.msgFileChip}>
                              <SymbolView
                                name={{
                                  ios: 'doc.fill',
                                  android: 'description',
                                  web: 'description',
                                }}
                                size={14}
                                tintColor={tc.textSecondary}
                              />
                              <Text numberOfLines={1} style={styles.msgFileChipText}>
                                {file.name}
                              </Text>
                            </View>
                          ))}
                          {message.text ? (
                            <Text selectable style={[styles.msgText, styles.msgTextUser]}>
                              {message.text}
                            </Text>
                          ) : null}
                        </View>
                      ) : error ? (
                        <View style={styles.errorCard}>
                          <View style={styles.errorHead}>
                            <SymbolView
                              name={{
                                ios: 'exclamationmark.triangle.fill',
                                android: 'warning',
                                web: 'warning',
                              }}
                              size={14}
                              tintColor={tc.danger}
                            />
                            <Text style={styles.errorTitle}>That request failed</Text>
                          </View>
                          <Text selectable style={styles.errorBody}>
                            {error}
                          </Text>
                          <View style={styles.errorActions}>
                            <TranscriptAction
                              label="Copy"
                              icon={{
                                ios: 'doc.on.doc',
                                android: 'content_copy',
                                web: 'content_copy',
                              }}
                              onPress={() => void copyMessage(error)}
                              accessibilityHint="Copies the error message"
                            />
                            {canRetryLast && (
                              <TranscriptAction
                                label="Try again"
                                accent
                                icon={{
                                  ios: 'arrow.clockwise',
                                  android: 'refresh',
                                  web: 'refresh',
                                }}
                                onPress={retryLastTurn}
                                accessibilityHint="Sends the same request again"
                              />
                            )}
                          </View>
                        </View>
                      ) : notesParts ? (
                        <>
                          {notesParts.before ? (
                            <MarkdownText text={notesParts.before} />
                          ) : null}
                          <View style={styles.notesCard}>
                            <View style={styles.notesHead}>
                              <View style={styles.notesTitleRow}>
                                <SymbolView
                                  name={{
                                    ios: 'doc.text',
                                    android: 'description',
                                    web: 'description',
                                  }}
                                  size={13}
                                  tintColor={tc.accent}
                                />
                                <Text style={styles.notesLabel} accessibilityRole="header">
                                  Notes
                                </Text>
                              </View>
                              <View style={styles.notesActions}>
                                <TranscriptAction
                                  label="Copy"
                                  icon={{
                                    ios: 'doc.on.doc',
                                    android: 'content_copy',
                                    web: 'content_copy',
                                  }}
                                  onPress={() => void copyMessage(notesParts.notes)}
                                  accessibilityHint="Copies these notes to the clipboard"
                                />
                                <TranscriptAction
                                  label={speakingThis ? 'Stop' : 'Listen'}
                                  icon={
                                    speakingThis
                                      ? { ios: 'stop.fill', android: 'stop', web: 'stop' }
                                      : {
                                          ios: 'speaker.wave.2.fill',
                                          android: 'volume_up',
                                          web: 'volume_up',
                                        }
                                  }
                                  onPress={toggleSpeech}
                                  accessibilityHint={
                                    speakingThis
                                      ? 'Stops reading these notes aloud'
                                      : 'Reads these notes aloud'
                                  }
                                />
                              </View>
                            </View>
                            <MarkdownText text={notesParts.notes} />
                          </View>
                          {notesParts.after ? (
                            <MarkdownText text={notesParts.after} />
                          ) : null}
                        </>
                      ) : (
                        <>
                          <MarkdownText text={message.text} />
                          {showActions && (
                            <View style={styles.msgActions}>
                              <TranscriptAction
                                label="Copy"
                                icon={{
                                  ios: 'doc.on.doc',
                                  android: 'content_copy',
                                  web: 'content_copy',
                                }}
                                onPress={() => void copyMessage(message.text)}
                                accessibilityHint="Copies this reply to the clipboard"
                              />
                              <TranscriptAction
                                label={speakingThis ? 'Stop' : 'Listen'}
                                icon={
                                  speakingThis
                                    ? { ios: 'stop.fill', android: 'stop', web: 'stop' }
                                    : {
                                        ios: 'speaker.wave.2.fill',
                                        android: 'volume_up',
                                        web: 'volume_up',
                                      }
                                }
                                onPress={toggleSpeech}
                                accessibilityHint={
                                  speakingThis
                                    ? 'Stops reading this reply aloud'
                                    : 'Reads this reply aloud'
                                }
                              />
                            </View>
                          )}
                        </>
                      )}
                      {message.role === 'bot' &&
                      message.sources &&
                      message.sources.length > 0 ? (
                        <SourceCards
                          sources={message.sources}
                          onOpen={(source) => void openSource(source)}
                        />
                      ) : null}
                    </View>
                  </Animated.View>
                );
              })}
              {busy && (
                <View style={[styles.msgRow, styles.thinkingRow]}>
                  <TypingDots />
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
                    tintColor={tc.accentInk}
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
                      hitSlop={6}
                      style={styles.attachmentRemove}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${file.name}`}>
                      <SymbolView
                        name={{ ios: 'xmark', android: 'close', web: 'close' }}
                        size={10}
                        tintColor={tc.text}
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
                tintColor={tc.accent}
              />
              <Text style={styles.addKeyLabel}>Add an API key</Text>
              <SymbolView
                name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                size={14}
                tintColor={tc.textSecondary}
              />
            </PressableScale>
          )}
          {!IS_WEB && (voice.starting || voice.recording || voice.transcribing) && (
            <View
              style={styles.voiceStatus}
              accessibilityLiveRegion="polite"
              accessibilityLabel={
                voice.starting
                  ? 'Opening the microphone'
                  : voice.recording
                    ? `Recording voice message, ${formatVoiceDuration(voice.durationMs)} elapsed`
                    : 'Transcribing voice message'
              }>
              <View style={[styles.voiceDot, voice.recording && styles.voiceDotLive]} />
              <Text style={styles.voiceStatusText}>
                {voice.starting
                  ? 'Opening the microphone…'
                  : voice.recording
                    ? `Listening… ${formatVoiceDuration(voice.durationMs)} · tap the mic to stop`
                    : 'Transcribing your voice note…'}
              </Text>
            </View>
          )}
          <View style={styles.composer}>
            <View
              style={[
                styles.composerField,
                composerFocused && styles.composerFieldFocused,
              ]}>
              <View style={styles.fieldTopLight} pointerEvents="none" />
              <PressableScale
                onPress={openAttachSheet}
                haptic={false}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={
                  pendingAttachments.length > 0
                    ? `Attach files, ${pendingAttachments.length} of ${MAX_UPLOAD_FILES} attached`
                    : 'Attach files'
                }
                accessibilityHint="Opens your phone's files: images, PDFs, text and documents">
                <SymbolView
                  name={{ ios: 'square.and.arrow.up', android: 'upload', web: 'upload' }}
                  size={20}
                  tintColor={tc.textSecondary}
                />
              </PressableScale>
              <View style={styles.inputWrap}>
                {draft.length > 0 && (
                  <Text
                    style={styles.composerMirror}
                    pointerEvents="none"
                    onTextLayout={handleMirrorLines}>
                    {draft}
                  </Text>
                )}
                <TextInput
                  style={[styles.input, styles.chatInput, composerHeightStyle]}
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={composerFocused || composerMotion ? 'Ask anything, paste links…' : ''}
                  placeholderTextColor={tc.textSecondary}
                  accessibilityLabel="Chat message"
                  accessibilityHint="Ask for music or paste a link. Attach files with the upload button."
                  autoCorrect={false}
                  autoCapitalize="none"
                  spellCheck={false}
                  multiline
                  onFocus={handleComposerFocus}
                  onBlur={handleComposerBlur}
                />
                {!composerFocused && draft.length === 0 && !composerMotion && (
                  <TypingPlaceholder prompts={COMPOSER_PROMPTS} accent={tc.accent} />
                )}
              </View>
              {!IS_WEB && (
                <PressableScale
                  onPress={() => void handleVoicePress()}
                  haptic={false}
                  hitSlop={8}
                  disabled={voice.starting || voice.transcribing}
                  accessibilityRole="button"
                  accessibilityLabel={
                    voice.recording
                      ? 'Stop recording'
                      : voice.transcribing
                        ? 'Transcribing voice message'
                        : 'Record a voice message'
                  }
                  accessibilityHint={
                    voice.recording
                      ? 'Stops recording and turns your voice into text'
                      : 'Records up to 60 seconds and turns your voice into text'
                  }
                  accessibilityState={{
                    disabled: voice.starting || voice.transcribing,
                    busy: voice.transcribing,
                  }}>
                  <SymbolView
                    name={
                      voice.recording
                        ? {
                            ios: 'stop.circle.fill',
                            android: 'stop_circle',
                            web: 'stop_circle',
                          }
                        : voice.transcribing
                          ? { ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }
                          : { ios: 'mic.fill', android: 'mic', web: 'mic' }
                    }
                    size={18}
                    tintColor={voice.recording ? tc.danger : tc.textSecondary}
                  />
                </PressableScale>
              )}
            </View>
            <PressableScale
              onPress={sendChat}
              haptic={false}
              hitSlop={8}
              disabled={!canSend}
              style={[styles.composerSend, !canSend && styles.composerSendBusy]}
              accessibilityRole="button"
              accessibilityLabel={busy ? 'Assistant is replying' : 'Send message'}
              accessibilityState={{ disabled: !canSend, busy }}>
              <View style={styles.composerSendFace}>
                <SymbolView
                  name={{ ios: 'arrow.up.circle.fill', android: 'send', web: 'send' }}
                  size={26}
                  tintColor={tc.accentInk}
                />
              </View>
            </PressableScale>
          </View>
        </View>
      </TabScreen>

      <AnimatedSheet
        visible={sheetVisible}
        onClose={closeChatSheet}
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

        <View style={styles.historyHead}>
          <Text style={styles.sheetSection}>Recent chats</Text>
          {historyNeedle ? (
            <Text style={styles.historyCount}>
              {filteredSessions.length} of {recentSessions.length}
            </Text>
          ) : null}
        </View>

        {recentSessions.length > 0 ? (
          <View style={styles.historySearch}>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={16}
              tintColor={tc.textSecondary}
            />
            <TextInput
              value={historyQuery}
              onChangeText={setHistoryQuery}
              placeholder="Search chats"
              placeholderTextColor={tc.textSecondary}
              style={styles.historyInput}
              accessibilityLabel="Search chat history"
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
            />
            {historyQuery.length > 0 ? (
              <PressableScale
                onPress={() => setHistoryQuery('')}
                hitSlop={8}
                style={styles.historyClear}
                accessibilityRole="button"
                accessibilityLabel="Clear chat search">
                <SymbolView
                  name={{ ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' }}
                  size={18}
                  tintColor={tc.textSecondary}
                />
              </PressableScale>
            ) : null}
          </View>
        ) : null}

        {recentSessions.length === 0 ? (
          <Text style={styles.sheetEmpty}>
            Your chats will show up here once you send a message.
          </Text>
        ) : filteredSessions.length === 0 ? (
          <View style={styles.historyEmpty}>
            <Text style={styles.sheetEmpty}>
              No chats match “{historyQuery.trim()}”.
            </Text>
            <PressableScale
              onPress={() => setHistoryQuery('')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear chat search">
              <Text style={styles.historyEmptyAction}>Clear search</Text>
            </PressableScale>
          </View>
        ) : (
          <ScrollView
            style={styles.sheetList}
            contentContainerStyle={styles.sheetListContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled">
            {pinnedSessions.length > 0 ? (
              <View style={styles.sessionGroup}>
                <Text style={styles.sessionGroupLabel} accessibilityRole="header">
                  Pinned
                </Text>
                {pinnedSessions.map(renderSessionRow)}
              </View>
            ) : null}
            {sessionGroups.map((group) => (
              <View key={group.key} style={styles.sessionGroup}>
                <Text style={styles.sessionGroupLabel} accessibilityRole="header">
                  {group.label}
                </Text>
                {group.sessions.map(renderSessionRow)}
              </View>
            ))}
          </ScrollView>
        )}
      </AnimatedSheet>

      <AnimatedSheet
        visible={attachSheetVisible}
        onClose={() => setAttachSheetVisible(false)}
        maxHeight="80%">
        <View style={styles.attachHead}>
          <Text style={styles.sheetTitle} accessibilityRole="header">
            Attach files
          </Text>
          <Text style={styles.sheetCaption}>
            {attachLoading
              ? 'Scanning your phone…'
              : `${attachFiltered.length} ${attachFiltered.length === 1 ? 'file' : 'files'} on your phone`}
          </Text>
        </View>
        <TextInput
          style={styles.attachSearch}
          value={attachQuery}
          onChangeText={setAttachQuery}
          placeholder="Search files…"
          placeholderTextColor={tc.textSecondary}
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel="Search files to attach"
        />
        <View style={styles.attachChips}>
          {ATTACH_KINDS.map((kind) => (
            <PressableScale
              key={kind}
              onPress={() => setAttachKind(kind)}
              style={[styles.attachChip, attachKind === kind && styles.attachChipOn]}
              accessibilityRole="button"
              accessibilityLabel={`Show ${ATTACH_KIND_LABEL[kind].toLowerCase()} files`}>
              <Text
                style={[styles.attachChipText, attachKind === kind && styles.attachChipTextOn]}>
                {ATTACH_KIND_LABEL[kind]}
              </Text>
            </PressableScale>
          ))}
        </View>
        <ScrollView
          style={styles.attachList}
          contentContainerStyle={styles.attachListContent}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {attachLoading && <Text style={styles.attachEmpty}>Scanning your files…</Text>}
          {!attachLoading && attachFiltered.length === 0 && (
            <Text style={styles.attachEmpty}>No files match.</Text>
          )}
          {attachFiltered.map((file) => {
            const supported = isSupportedUpload(recentFileToAsset(file));
            const picked = attachPicked.has(file.uri);
            const sizeLabel = formatBytesSize(file.size);
            return (
              <PressableScale
                key={file.uri}
                onPress={() => toggleAttachFile(file)}
                disabled={!supported}
                haptic={false}
                style={[styles.attachRow, picked && styles.attachRowOn]}
                accessibilityRole="button"
                accessibilityLabel={`${file.name} in ${file.folder || 'phone storage'}`}
                accessibilityHint={
                  supported ? 'Tap to include in the attachment tray' : 'Not supported for chat'
                }
                accessibilityState={{ selected: picked, disabled: !supported }}>
                <View style={styles.attachBadge}>
                  <Text style={styles.attachBadgeText}>{attachBadgeText(file.name)}</Text>
                </View>
                <View style={styles.attachRowMain}>
                  <Text numberOfLines={1} style={styles.attachRowName}>
                    {file.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.attachRowMeta}>
                    {(file.folder || 'Phone') + (sizeLabel ? ` · ${sizeLabel}` : '')}
                    {!supported ? ' · can\'t attach' : ''}
                  </Text>
                </View>
                {picked && (
                  <SymbolView
                    name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }}
                    size={20}
                    tintColor={tc.accent}
                  />
                )}
              </PressableScale>
            );
          })}
        </ScrollView>
        <View style={styles.attachFooter}>
          <PressableScale
            onPress={handleSystemPickerUpload}
            style={styles.attachBrowse}
            accessibilityRole="button"
            accessibilityLabel="Browse other folders with the system picker">
            <Text style={styles.attachBrowseText}>Browse other folders…</Text>
          </PressableScale>
          <PressableScale
            onPress={confirmAttachFiles}
            disabled={attachPicked.size === 0}
            haptic={false}
            style={[styles.attachConfirm, attachPicked.size === 0 && styles.attachConfirmOff]}
            accessibilityRole="button"
            accessibilityLabel={`Attach ${attachPicked.size} selected files`}
            accessibilityState={{ disabled: attachPicked.size === 0 }}>
            <Text style={styles.attachConfirmText}>
              {attachPicked.size > 0 ? `Attach ${attachPicked.size}` : 'Attach'}
            </Text>
          </PressableScale>
        </View>
      </AnimatedSheet>
    </>
  );
}

/**
 * The composer's typewriter placeholder: types an example prompt out, holds
 * it, deletes it, and moves to the next — with a blinking accent caret.
 * Translated from the 21st.dev liquid-glass PromptComposer. Mounted only
 * while the field is empty and unfocused; reduced motion never mounts it and
 * the static TextInput placeholder shows instead.
 */
const COMPOSER_TYPE_MS = 34;
const COMPOSER_HOLD_MS = 2100;
const COMPOSER_ERASE_MS = 14;
const COMPOSER_ERASE_GAP_MS = 380;

function TypingPlaceholderImpl({
  prompts,
  accent,
}: {
  prompts: string[];
  accent: string;
}) {
  const styles = useThemedStyles(stylesFactory);
  const [typed, setTyped] = useState('');
  const caret = useSharedValue(1);
  const caretStyle = useAnimatedStyle(() => ({ opacity: caret.value }));

  useEffect(() => {
    if (prompts.length === 0) return;
    let index = 0;
    let count = 0;
    let deleting = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const full = prompts[index % prompts.length] ?? '';
      if (!deleting) {
        count += 1;
        setTyped(full.slice(0, count));
        if (count >= full.length) {
          deleting = true;
          timer = setTimeout(tick, COMPOSER_HOLD_MS);
          return;
        }
        timer = setTimeout(tick, COMPOSER_TYPE_MS + Math.random() * 24);
        return;
      }
      count = Math.max(0, count - 3);
      setTyped(full.slice(0, count));
      if (count === 0) {
        deleting = false;
        index += 1;
        timer = setTimeout(tick, COMPOSER_ERASE_GAP_MS);
        return;
      }
      timer = setTimeout(tick, COMPOSER_ERASE_MS);
    };
    timer = setTimeout(tick, 900);
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [prompts]);

  useEffect(() => {
    // Shared values are mutable by design - the caret blink is a fire-and-
    // forget loop started on mount.
    // eslint-disable-next-line react-hooks/immutability
    caret.value = withRepeat(withTiming(0, { duration: 850 }), -1, true);
  }, [caret]);

  return (
    <View
      style={styles.typingOverlay}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants">
      <Text style={styles.typingText}>{typed}</Text>
      <Animated.View style={[styles.typingCaret, { backgroundColor: accent }, caretStyle]} />
    </View>
  );
}

const TypingPlaceholder = memo(TypingPlaceholderImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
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
    color: c.text,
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
    backgroundColor: c.accent,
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
    backgroundColor: c.glassWeak,
    borderRadius: 20,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  msgBubbleNotes: {
    // The notes card owns its own border and padding; it fills the row instead
    // of hugging the text so the box reads as a writing surface.
    flex: 1,
    gap: spacing.md,
  },
  msgText: {
    ...type.bodyLg,
    color: c.text,
  },
  msgTextUser: {
    color: c.text,
  },
  // Combined user bubble: attachments stack above the caption text.
  userContent: {
    gap: 8,
  },
  msgImages: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  msgImage: {
    width: 96,
    height: 96,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.glassWeak,
  },
  msgFileChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.glassWeak,
  },
  msgFileChipText: {
    ...type.label,
    color: c.text,
    flexShrink: 1,
  },
  msgActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  msgAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.glassWeak,
  },
  msgActionAccent: {
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  msgActionLabel: {
    ...type.label,
    color: c.textSecondary,
  },
  msgActionLabelAccent: {
    color: c.accent,
  },
  notesCard: {
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    borderRadius: radius.lg,
    backgroundColor: c.glassWeak,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
  },
  notesHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    marginBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.hairlineSoft,
  },
  notesActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sourceList: {
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
  sourceHeading: {
    ...type.micro,
    color: c.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  sourceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: c.glassWeak,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineSoft,
  },
  sourceBody: {
    flex: 1,
    gap: 1,
  },
  sourceTitle: {
    ...type.bodySm,
    color: c.text,
  },
  sourceHost: {
    ...type.micro,
    color: c.textSecondary,
  },
  notesTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  notesLabel: {
    ...type.label,
    color: c.accent,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  errorCard: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
  },
  errorHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  errorTitle: {
    ...type.bodySemiBold,
    color: c.danger,
  },
  errorBody: {
    ...type.body,
    color: c.text,
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  thinkingRow: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  thinkingText: {
    ...type.bodySm,
    color: c.textSecondary,
    flexShrink: 1,
  },
  typingDots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 20,
    paddingHorizontal: 2,
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  thinkingStop: {
    marginLeft: 'auto',
    paddingHorizontal: spacing.sm,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.glass,
    backgroundColor: c.surface,
  },
  thinkingStopText: {
    ...type.label,
    color: c.text,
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
    backgroundColor: c.surface,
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
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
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
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  addKeyLabel: {
    ...type.bodyMedium,
    color: c.accent,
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
    // Icons ride the bottom edge so they stay with the last text line as the
    // field grows; the input's own padding keeps them centered when it is 1
    // line tall.
    alignItems: 'flex-end',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    ...shadow.bubble,
  },
  composerFieldFocused: {
    borderColor: c.accentLine,
  },
  fieldTopLight: {
    position: 'absolute',
    top: 0,
    left: spacing.md,
    right: spacing.md,
    height: 1,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  inputWrap: {
    flex: 1,
  },
  typingOverlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingTop: 10,
    paddingBottom: 10,
  },
  typingText: {
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 22,
    fontFamily: fonts.body,
    color: c.textSecondary,
  },
  typingCaret: {
    width: 2,
    height: 14,
    borderRadius: 1,
    backgroundColor: c.accent,
  },
  input: {
    color: c.text,
    // 16 also keeps iOS from zooming the field on focus.
    fontSize: 16,
    fontFamily: fonts.body,
    padding: 0,
  },
  chatInput: {
    // Grows with the draft up to five lines, then scrolls inside the field.
    // Height comes from composerHeightStyle (JS line measurement above):
    // Yoga's auto-measure collapses this field to one line on Android.
    flex: 0,
    lineHeight: CHAT_INPUT_LINE_HEIGHT,
    paddingTop: 10,
    paddingBottom: 10,
  },
  composerMirror: {
    // Invisible twin of chatInput used to count wrapped lines — same font,
    // size and line height, same width, out of the layout flow.
    position: 'absolute',
    left: 0,
    right: 0,
    top: 10,
    opacity: 0,
    fontSize: 16,
    lineHeight: CHAT_INPUT_LINE_HEIGHT,
    fontFamily: fonts.body,
    padding: 0,
  },
  composerSend: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerSendFace: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
    overflow: 'hidden',
  },
  composerSendBusy: {
    opacity: 0.45,
  },
  voiceStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.xs,
  },
  voiceDot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
    backgroundColor: c.textSecondary,
  },
  voiceDotLive: {
    backgroundColor: c.danger,
  },
  voiceStatusText: {
    ...type.micro,
    color: c.textSecondary,
    flexShrink: 1,
  },
  attachHead: {
    gap: 2,
    marginBottom: spacing.sm,
  },
  attachSearch: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface,
    color: c.text,
    fontSize: 16,
    fontFamily: fonts.body,
    marginBottom: spacing.sm,
  },
  attachChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  attachChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface,
  },
  attachChipOn: {
    borderColor: c.accent,
    backgroundColor: c.accentFaint,
  },
  attachChipText: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  attachChipTextOn: {
    ...type.bodySm,
    color: c.accent,
  },
  attachList: {
    flexGrow: 0,
    maxHeight: 420,
  },
  attachListContent: {
    gap: spacing.xs,
    paddingBottom: spacing.sm,
  },
  attachEmpty: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    paddingVertical: spacing.xl,
  },
  attachRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface,
  },
  attachRowOn: {
    borderColor: c.accent,
    backgroundColor: c.accentFaint,
  },
  attachBadge: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachBadgeText: {
    ...type.micro,
    color: c.textSecondary,
  },
  attachRowMain: {
    flex: 1,
    gap: 2,
  },
  attachRowName: {
    ...type.bodyMedium,
    color: c.text,
  },
  attachRowMeta: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  attachFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
  attachBrowse: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  attachBrowseText: {
    ...type.bodyMedium,
    color: c.textSecondary,
  },
  attachConfirm: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.accent,
  },
  attachConfirmOff: {
    opacity: 0.45,
  },
  attachConfirmText: {
    ...type.bodyMedium,
    color: c.accentInk,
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
    backgroundColor: c.surface,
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
    backgroundColor: c.surface,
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
    backgroundColor: c.surface,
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
