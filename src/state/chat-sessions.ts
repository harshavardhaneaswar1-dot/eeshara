import { removeCachedEmbeddingsByPrefix } from '@/intelligence/embeddings/embedding-cache';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type {
  ChatReplyFile,
  ChatReplyImage,
  ChatReplyReminder,
  ChatSource,
  ChatToolTrace,
} from '@/api/chat-ai';
import { recordDiagnostic } from '@/state/diagnostics';

export type ChatRole = 'user' | 'bot';

export type ChatSessionAttachment = {
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number;
};

export type ChatSessionMessage = {
  role: ChatRole;
  text: string;
  /** 'notes' renders the reply in the dedicated notes card. */
  kind?: 'notes';
  /** Tool timeline persisted with the reply, for transparency after a reload. */
  tools?: ChatToolTrace[];
  /** Web pages the reply used, rendered as source cards. */
  sources?: ChatSource[];
  /** Files/images the user attached — rendered inside the same bubble. */
  attachments?: ChatSessionAttachment[];
  /** Pictures the assistant showed inline — rendered under the reply text. */
  images?: ChatReplyImage[];
  /** Alternate regenerations of an assistant reply; `text` mirrors the active one. */
  variants?: string[];
  /** Index into `variants` that `text` currently holds. */
  variantIndex?: number;
  /** Local thumbs feedback on an assistant reply. */
  feedback?: 'good' | 'bad';
  /** The reply was cut short by the user pressing Stop. */
  interrupted?: boolean;
  /** Files created for the user during this turn. */
  files?: ChatReplyFile[];
  /** Reminders scheduled during this turn. */
  reminders?: ChatReplyReminder[];
};

export type ChatConversationSummary = {
  version: number;
  text: string;
  /** Number of leading messages represented by this checkpoint. */
  coveredMessageCount: number;
  createdAt: number;
  tokenCount: number;
};

export type ChatSession = {
  id: string;
  /** First user line — the drawer label. */
  title: string;
  messages: ChatSessionMessage[];
  /** Compacted checkpoint; original messages remain stored unchanged. */
  summary?: ChatConversationSummary;
  updatedAt: number;
  /** Pinned conversations stay in their own drawer section above the date groups. */
  pinned?: boolean;
};

/**
 * Chat history lives beside the rest of the app's local data: a plain
 * AsyncStorage list so the drawer can list past conversations without a
 * database. The '@music' prefix keeps it inside resetAppData's wipe.
 */
const STORAGE_KEY = '@music:chat-sessions-v1';

/** Old conversations beyond this drop off — the drawer stays light. */
const MAX_SESSIONS = 30;

let sessionsCache: ChatSession[] | null = null;
let loadPromise: Promise<ChatSession[]> | null = null;
let sessionsRevision = 0;
let sessionsLoadFailed = false;
let mutationQueue: Promise<unknown> = Promise.resolve();

function enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
  const run = mutationQueue.then(task, task);
  mutationQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function isSource(value: unknown): value is ChatSource {
  if (!value || typeof value !== 'object') return false;
  const source = value as Partial<ChatSource>;
  return typeof source.title === 'string' && typeof source.url === 'string';
}

function isTrace(value: unknown): value is ChatToolTrace {
  if (!value || typeof value !== 'object') return false;
  const trace = value as Partial<ChatToolTrace>;
  return (
    typeof trace.name === 'string' &&
    typeof trace.label === 'string' &&
    typeof trace.ok === 'boolean'
  );
}

function isMessageAttachment(value: unknown): value is ChatSessionAttachment {
  if (!value || typeof value !== 'object') return false;
  const attachment = value as Partial<ChatSessionAttachment>;
  return typeof attachment.uri === 'string' && typeof attachment.name === 'string';
}

function isReplyImage(value: unknown): value is ChatReplyImage {
  if (!value || typeof value !== 'object') return false;
  const image = value as Partial<ChatReplyImage>;
  return (
    typeof image.url === 'string' &&
    image.url.length > 0 &&
    (image.caption === undefined || typeof image.caption === 'string')
  );
}

function isConversationSummary(value: unknown): value is ChatConversationSummary {
  if (!value || typeof value !== 'object') return false;
  const summary = value as Partial<ChatConversationSummary>;
  return (
    typeof summary.version === 'number' &&
    typeof summary.text === 'string' &&
    typeof summary.coveredMessageCount === 'number' &&
    typeof summary.createdAt === 'number' &&
    typeof summary.tokenCount === 'number'
  );
}

/**
 * Drops only invalid optional fields instead of discarding a whole message or
 * conversation when one nested entry is malformed.
 */
function sanitizeMessage(value: unknown): ChatSessionMessage | null {
  if (!value || typeof value !== 'object') return null;
  const message = value as Partial<ChatSessionMessage>;
  if (message.role !== 'user' && message.role !== 'bot') return null;
  if (typeof message.text !== 'string') return null;
  const clean: ChatSessionMessage = { role: message.role, text: message.text };
  if (message.kind === 'notes') clean.kind = 'notes';
  if (Array.isArray(message.tools)) {
    const tools = message.tools.filter(isTrace);
    if (tools.length > 0) clean.tools = tools;
  }
  if (Array.isArray(message.sources)) {
    const sources = message.sources.filter(isSource);
    if (sources.length > 0) clean.sources = sources;
  }
  if (Array.isArray(message.attachments)) {
    const attachments = message.attachments.filter(isMessageAttachment);
    if (attachments.length > 0) clean.attachments = attachments;
  }
  if (Array.isArray(message.images)) {
    const images = message.images.filter(isReplyImage);
    if (images.length > 0) clean.images = images;
  }
  if (Array.isArray(message.variants)) {
    const variants = message.variants.filter((item): item is string => typeof item === 'string');
    if (variants.length > 0) {
      clean.variants = variants;
      const index = typeof message.variantIndex === 'number' ? Math.floor(message.variantIndex) : 0;
      clean.variantIndex = Math.min(Math.max(0, index), variants.length - 1);
      clean.text = variants[clean.variantIndex] ?? clean.text;
    }
  }
  if (message.feedback === 'good' || message.feedback === 'bad') clean.feedback = message.feedback;
  if (message.interrupted === true) clean.interrupted = true;
  if (Array.isArray(message.files)) {
    const files = message.files.filter(
      (file): file is ChatReplyFile =>
        Boolean(file) &&
        typeof file.name === 'string' &&
        typeof file.uri === 'string' &&
        typeof file.mimeType === 'string' &&
        typeof file.size === 'number',
    );
    if (files.length > 0) clean.files = files;
  }
  if (Array.isArray(message.reminders)) {
    const reminders = message.reminders.filter(
      (reminder): reminder is ChatReplyReminder =>
        Boolean(reminder) &&
        typeof reminder.id === 'string' &&
        typeof reminder.title === 'string' &&
        typeof reminder.at === 'number',
    );
    if (reminders.length > 0) clean.reminders = reminders;
  }
  return clean;
}

function sanitizeSession(value: unknown): ChatSession | null {
  if (!value || typeof value !== 'object') return null;
  const session = value as Partial<ChatSession>;
  if (
    typeof session.id !== 'string' ||
    typeof session.title !== 'string' ||
    typeof session.updatedAt !== 'number' ||
    !Number.isFinite(session.updatedAt)
  ) {
    return null;
  }
  const messages = Array.isArray(session.messages)
    ? session.messages
        .map(sanitizeMessage)
        .filter((message): message is ChatSessionMessage => message !== null)
    : [];
  return {
    id: session.id,
    title: session.title.slice(0, 200),
    messages,
    ...(isConversationSummary(session.summary) ? { summary: session.summary } : {}),
    updatedAt: session.updatedAt,
    ...(typeof session.pinned === 'boolean' ? { pinned: session.pinned } : {}),
  };
}

function parseSessions(raw: string | null): ChatSession[] {
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map(sanitizeSession)
    .filter((session): session is ChatSession => session !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SESSIONS);
}

function reportStorageError(operation: string, error: unknown): void {
  void recordDiagnostic({
    level: 'warning',
    source: 'Chat history',
    category: 'storage',
    message: `${operation} failed: ${error instanceof Error ? error.message : String(error)}`,
  }).catch(() => undefined);
}

/** Newest first. A failed read is not cached, so later writes cannot wipe stored chats. */
export async function loadChatSessions(): Promise<ChatSession[]> {
  if (sessionsCache) return sessionsCache;
  if (loadPromise) return loadPromise;
  const revision = sessionsRevision;
  const pending = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const loaded = parseSessions(raw);
      if (revision === sessionsRevision) {
        sessionsLoadFailed = false;
        sessionsCache = loaded;
      }
      return sessionsCache ?? loaded;
    } catch (error) {
      if (revision === sessionsRevision) sessionsLoadFailed = true;
      reportStorageError('Reading saved chats', error);
      return sessionsCache ?? [];
    }
  })();
  loadPromise = pending;
  try {
    return await pending;
  } finally {
    if (loadPromise === pending) loadPromise = null;
  }
}

/** Clears the in-memory chat cache during a full app reset. */
export function resetChatSessionsSnapshot(): void {
  sessionsRevision += 1;
  sessionsCache = null;
  loadPromise = null;
  sessionsLoadFailed = false;
}

async function evictSessionEmbeddings(sessions: ChatSession[]): Promise<void> {
  await Promise.all(
    sessions.map(async (item) => {
      await removeCachedEmbeddingsByPrefix(`conversation-message:${item.id}:`).catch(
        () => undefined,
      );
      await removeCachedEmbeddingsByPrefix(`conversation-summary:${item.id}`).catch(
        () => undefined,
      );
    }),
  );
}

/**
 * Upsert one conversation and return the refreshed list, so callers can set
 * drawer state straight from the write. Storage failures still return the
 * in-memory list — losing persistence must not break the drawer — but are
 * reported through `onError` and Diagnostics.
 */
export async function saveChatSession(
  session: ChatSession,
  onError?: (error: unknown) => void,
): Promise<ChatSession[]> {
  return enqueueMutation(async () => {
    const revision = sessionsRevision;
    const sessions = await loadChatSessions();
    if (sessionsLoadFailed) {
      const error = new Error('Saved chats could not be read, so this change was not saved.');
      onError?.(error);
      return sessions;
    }
    if (revision !== sessionsRevision) return sessionsCache ?? sessions;
    // Autosave builds a fresh object from the live log, so carry the drawer-only
    // pinned flag over from the stored copy instead of silently unpinning it.
    const existing = sessions.find((item) => item.id === session.id);
    const stored = existing?.pinned ? { ...session, pinned: true } : session;
    const next = [stored, ...sessions.filter((item) => item.id !== session.id)]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SESSIONS);
    let persisted = false;
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      persisted = true;
    } catch (error) {
      reportStorageError('Saving chat', error);
      onError?.(error);
    }
    if (revision !== sessionsRevision) return sessionsCache ?? sessions;
    if (!persisted) return sessions;
    sessionsCache = next;
    const retainedIds = new Set(next.map((item) => item.id));
    const evicted = sessions.filter((item) => !retainedIds.has(item.id));
    if (evicted.length > 0) await evictSessionEmbeddings(evicted);
    return next;
  });
}

export function createChatSessionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Pin or unpin one conversation and return the refreshed list. */
export async function setChatSessionPinned(
  id: string,
  pinned: boolean,
  onError?: (error: unknown) => void,
): Promise<ChatSession[]> {
  return enqueueMutation(async () => {
    const revision = sessionsRevision;
    const sessions = await loadChatSessions();
    if (sessionsLoadFailed) {
      onError?.(new Error('Saved chats could not be read, so this change was not saved.'));
      return sessions;
    }
    if (revision !== sessionsRevision) return sessionsCache ?? sessions;
    const next = sessions.map((session) =>
      session.id === id ? { ...session, pinned } : session,
    );
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      reportStorageError('Updating chat pin', error);
      onError?.(error);
      return sessions;
    }
    if (revision === sessionsRevision) sessionsCache = next;
    return next;
  });
}

/** Remove one conversation and return the refreshed list. */
export async function deleteChatSession(
  id: string,
  onError?: (error: unknown) => void,
): Promise<ChatSession[]> {
  return enqueueMutation(async () => {
    const revision = sessionsRevision;
    const sessions = await loadChatSessions();
    if (sessionsLoadFailed) {
      onError?.(new Error('Saved chats could not be read, so this change was not saved.'));
      return sessions;
    }
    if (revision !== sessionsRevision) return sessionsCache ?? sessions;
    const next = sessions.filter((item) => item.id !== id);
    let persisted = false;
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      persisted = true;
    } catch (error) {
      reportStorageError('Deleting chat', error);
      onError?.(error);
    }
    if (revision !== sessionsRevision) return sessionsCache ?? sessions;
    if (!persisted) return sessions;
    sessionsCache = next;
    await removeCachedEmbeddingsByPrefix(`conversation-message:${id}:`).catch(
      () => undefined,
    );
    await removeCachedEmbeddingsByPrefix(`conversation-summary:${id}`).catch(
      () => undefined,
    );
    return next;
  });
}
