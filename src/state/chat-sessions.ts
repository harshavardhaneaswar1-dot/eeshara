import { removeCachedEmbeddingsByPrefix } from '@/intelligence/embeddings/embedding-cache';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ChatReplyImage, ChatSource, ChatToolTrace } from '@/api/chat-ai';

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

function isMessageAttachment(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const attachment = value as Partial<ChatSessionAttachment>;
  return typeof attachment.uri === 'string' && typeof attachment.name === 'string';
}

function isReplyImage(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const image = value as Partial<ChatReplyImage>;
  return (
    typeof image.url === 'string' &&
    image.url.length > 0 &&
    (image.caption === undefined || typeof image.caption === 'string')
  );
}

function isMessage(value: unknown): value is ChatSessionMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatSessionMessage>;
  return (
    (message.role === 'user' || message.role === 'bot') &&
    typeof message.text === 'string' &&
    (message.kind === undefined || message.kind === 'notes') &&
    (message.tools === undefined ||
      (Array.isArray(message.tools) && message.tools.every(isTrace))) &&
    (message.sources === undefined ||
      (Array.isArray(message.sources) && message.sources.every(isSource))) &&
    (message.attachments === undefined ||
      (Array.isArray(message.attachments) && message.attachments.every(isMessageAttachment))) &&
    (message.images === undefined ||
      (Array.isArray(message.images) && message.images.every(isReplyImage)))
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

function isSession(value: unknown): value is ChatSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<ChatSession>;
  return (
    typeof session.id === 'string' &&
    typeof session.title === 'string' &&
    typeof session.updatedAt === 'number' &&
    (session.summary === undefined || isConversationSummary(session.summary)) &&
    (session.pinned === undefined || typeof session.pinned === 'boolean') &&
    Array.isArray(session.messages) &&
    session.messages.every(isMessage)
  );
}

/** Newest first. Corrupt or foreign payloads resolve to an empty list. */
export async function loadChatSessions(): Promise<ChatSession[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isSession)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SESSIONS);
  } catch {
    return [];
  }
}

/**
 * Upsert one conversation and return the refreshed list, so callers can set
 * drawer state straight from the write. Storage failures still return the
 * in-memory list — losing persistence must not break the drawer.
 */
export async function saveChatSession(session: ChatSession): Promise<ChatSession[]> {
  const sessions = await loadChatSessions();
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
  } catch {
    // Best effort — the caller keeps the returned list in memory.
  }
  if (persisted) {
    const retainedIds = new Set(next.map((item) => item.id));
    const evicted = sessions.filter((item) => !retainedIds.has(item.id));
    await Promise.all(evicted.map(async (item) => {
      await removeCachedEmbeddingsByPrefix(`conversation-message:${item.id}:`).catch(() => undefined);
      await removeCachedEmbeddingsByPrefix(`conversation-summary:${item.id}`).catch(() => undefined);
    }));
  }
  return next;
}

export function createChatSessionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Pin or unpin one conversation and return the refreshed list. */
export async function setChatSessionPinned(
  id: string,
  pinned: boolean,
): Promise<ChatSession[]> {
  const sessions = await loadChatSessions();
  const next = sessions.map((session) =>
    session.id === id ? { ...session, pinned } : session,
  );
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Best effort — the caller keeps the returned list in memory.
  }
  return next;
}

/** Remove one conversation and return the refreshed list. */
export async function deleteChatSession(id: string): Promise<ChatSession[]> {
  const sessions = await loadChatSessions();
  const next = sessions.filter((item) => item.id !== id);
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Best effort — the caller keeps the returned list in memory.
  }
  await removeCachedEmbeddingsByPrefix(`conversation-message:${id}:`).catch(() => undefined);
  await removeCachedEmbeddingsByPrefix(`conversation-summary:${id}`).catch(() => undefined);
  return next;
}
