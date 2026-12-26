import type { ChatSession, ChatSessionMessage } from '@/state/chat-sessions';

const STOP_WORDS = new Set([
  'the','and','for','that','this','with','from','what','when','where','which',
  'who','how','why','are','was','were','you','your','our','their','have','has',
  'had','can','could','would','should','about','into','onto','then','than',
  'there','here','also','just','please','tell','show','give','make','does',
]);

export type RetrievedConversationExcerpt = {
  sessionId: string;
  title: string;
  role: 'user' | 'assistant';
  messageIndex: number;
  updatedAt: number;
  text: string;
  score: number;
};

function terms(value: string): string[] {
  return value
    .toLocaleLowerCase()
    .split(/\\s+/)
    .map((part) => part.replace(/^[.,!?;:()[\\]{}"']+|[.,!?;:()[\\]{}"']+$/g, ''))
    .filter((part) => part.length > 1 && !STOP_WORDS.has(part));
}

function scoreMessage(queryTerms: string[], message: ChatSessionMessage): number {
  const content = message.text.toLocaleLowerCase();
  const messageTerms = new Set(terms(message.text));
  const matches = queryTerms.filter((term) => messageTerms.has(term)).length;
  if (matches === 0) return 0;
  const coverage = matches / queryTerms.length;
  const phraseBonus =
    queryTerms.length > 1 && content.includes(queryTerms.join(' ')) ? 0.35 : 0;
  return coverage + phraseBonus;
}

/**
 * Local lexical retrieval v1. It searches old turns in the active conversation
 * and the other saved conversations, returning source-linked excerpts.
 */
export function retrieveConversationExcerpts(args: {
  query: string;
  sessions: ChatSession[];
  activeSessionId: string;
  activeMessages: ChatSessionMessage[];
  limit?: number;
}): RetrievedConversationExcerpt[] {
  const queryTerms = [...new Set(terms(args.query))];
  if (queryTerms.length === 0) return [];

  const candidates: RetrievedConversationExcerpt[] = [];
  const addMessages = (
    sessionId: string,
    title: string,
    updatedAt: number,
    messages: ChatSessionMessage[],
    startIndex: number,
    endIndex: number,
  ) => {
    for (let index = startIndex; index < endIndex; index += 1) {
      const message = messages[index];
      if (!message || !message.text.trim()) continue;
      const score = scoreMessage(queryTerms, message);
      if (score <= 0) continue;
      candidates.push({
        sessionId,
        title,
        role: message.role === 'user' ? 'user' : 'assistant',
        messageIndex: index,
        updatedAt,
        text: message.text.replace(/\\s+/g, ' ').trim().slice(0, 900),
        score,
      });
    }
  };

  // Search only older turns in the active conversation; recent 20 stay verbatim.
  const activeCutoff = Math.max(0, args.activeMessages.length - 20);
  addMessages(
    args.activeSessionId,
    'Current conversation',
    Date.now(),
    args.activeMessages,
    0,
    activeCutoff,
  );

  for (const session of args.sessions) {
    if (session.id === args.activeSessionId) continue;
    addMessages(session.id, session.title, session.updatedAt, session.messages, 0, session.messages.length);
  }

  return candidates
    .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
    .slice(0, args.limit ?? 4);
}

export function formatConversationExcerpts(
  excerpts: RetrievedConversationExcerpt[],
): string {
  if (excerpts.length === 0) return '';
  return excerpts
    .map(
      (item) =>
        `[Saved conversation: ${item.title} · message ${item.messageIndex + 1} · ${item.role}]\\n${item.text}`,
    )
    .join('\\n\\n');
}
