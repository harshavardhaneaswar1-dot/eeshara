import AsyncStorage from '@react-native-async-storage/async-storage';

export type ChatRole = 'user' | 'bot';

export type ChatSessionMessage = {
  role: ChatRole;
  text: string;
};

export type ChatSession = {
  id: string;
  /** First user line — the drawer label. */
  title: string;
  messages: ChatSessionMessage[];
  updatedAt: number;
};

/**
 * Chat history lives beside the rest of the app's local data: a plain
 * AsyncStorage list so the drawer can list past conversations without a
 * database. The '@music' prefix keeps it inside resetAppData's wipe.
 */
const STORAGE_KEY = '@music:chat-sessions-v1';

/** Old conversations beyond this drop off — the drawer stays light. */
const MAX_SESSIONS = 30;

function isMessage(value: unknown): value is ChatSessionMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatSessionMessage>;
  return (
    (message.role === 'user' || message.role === 'bot') && typeof message.text === 'string'
  );
}

function isSession(value: unknown): value is ChatSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<ChatSession>;
  return (
    typeof session.id === 'string' &&
    typeof session.title === 'string' &&
    typeof session.updatedAt === 'number' &&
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
  const next = [session, ...sessions.filter((item) => item.id !== session.id)]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SESSIONS);
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Best effort — the caller keeps the returned list in memory.
  }
  return next;
}

export function createChatSessionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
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
  return next;
}
