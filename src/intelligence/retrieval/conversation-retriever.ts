import type { ChatSession, ChatSessionMessage } from '@/state/chat-sessions';
import {
  compressEmbedding,
  cosineSimilarityCompressed,
  embedDocumentChunks,
  embedSearchQuery,
} from '@/intelligence/embeddings/gemini-embeddings';
import {
  getCachedEmbedding,
  setCachedEmbeddings,
} from '@/intelligence/embeddings/embedding-cache';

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
  sourceKind: 'message' | 'summary';
  updatedAt: number;
  text: string;
  score: number;
};

function terms(value: string): string[] {
  return value
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((part) => part.replace(/^[.,!?;:()[\]{}"']+|[.,!?;:()[\]{}"']+$/g, ''))
    .filter((part) => part.length > 1 && !STOP_WORDS.has(part));
}

function lexicalScore(queryTerms: string[], text: string): number {
  if (queryTerms.length === 0) return 0;
  const content = text.toLocaleLowerCase();
  const textTerms = new Set(terms(text));
  const matches = queryTerms.filter((term) => textTerms.has(term)).length;
  if (matches === 0) return 0;
  const phraseBonus =
    queryTerms.length > 1 && content.includes(queryTerms.join(' ')) ? 0.3 : 0;
  return Math.min(1, matches / queryTerms.length + phraseBonus);
}

/**
 * Search saved conversation summaries and older messages using Gemini vectors.
 * The most recent 20 messages of the active conversation remain untouched in
 * the main prompt and are not duplicated as retrieval results.
 */
export async function retrieveConversationExcerpts(args: {
  query: string;
  sessions: ChatSession[];
  activeSessionId: string;
  activeMessages: ChatSessionMessage[];
  limit?: number;
  queryVector?: number[] | null;
  signal?: AbortSignal;
}): Promise<RetrievedConversationExcerpt[]> {
  if (!args.query.trim()) return [];
  const queryTerms = [...new Set(terms(args.query))];
  const candidates: RetrievedConversationExcerpt[] = [];
  const activeCutoff = Math.max(0, args.activeMessages.length - 20);

  const sources: {
    key: string;
    sessionId: string;
    title: string;
    updatedAt: number;
    role: 'user' | 'assistant';
    messageIndex: number;
    sourceKind: 'message' | 'summary';
    text: string;
  }[] = [];

  for (const session of args.sessions) {
    if (session.id !== args.activeSessionId && session.summary?.text.trim()) {
      sources.push({
        key: `conversation-summary:${session.id}`,
        sessionId: session.id,
        title: session.title,
        updatedAt: session.updatedAt,
        role: 'assistant',
        messageIndex: -1,
        sourceKind: 'summary',
        text: session.summary.text.slice(0, 6_000),
      });
    }

    const messages =
      session.id === args.activeSessionId ? args.activeMessages : session.messages;
    const endIndex = session.id === args.activeSessionId ? activeCutoff : messages.length;
    for (let index = 0; index < endIndex; index += 1) {
      const message = messages[index];
      if (!message?.text.trim()) continue;
      sources.push({
        key: `conversation-message:${session.id}:${index}`,
        sessionId: session.id,
        title: session.id === args.activeSessionId ? 'Current conversation' : session.title,
        updatedAt: session.updatedAt,
        role: message.role === 'user' ? 'user' : 'assistant',
        messageIndex: index,
        sourceKind: 'message',
        text: message.text.replace(/\s+/g, ' ').trim().slice(0, 1_200),
      });
    }
  }

  const lexicalCandidates = sources
    .map((source) => ({ source, lexical: lexicalScore(queryTerms, source.text) }))
    .filter((item) => item.lexical > 0)
    .sort((a, b) => b.lexical - a.lexical || b.source.updatedAt - a.source.updatedAt)
    .slice(0, 30)
    .map((item) => item.source);
  // Include a bounded recent-message pool as well as lexical matches. This
  // lets vectors recover paraphrases that share no exact query terms.
  const recentMessageSources = sources
    .filter((source) => source.sourceKind === 'message')
    .sort((a, b) => b.updatedAt - a.updatedAt || b.messageIndex - a.messageIndex)
    .slice(0, 40);
  const semanticSources = [
    ...sources.filter((source) => source.sourceKind === 'summary'),
    ...lexicalCandidates,
    ...recentMessageSources,
  ].filter((source, index, all) => all.findIndex((item) => item.key === source.key) === index)
   .slice(0, 80);

  try {
    const queryVector = args.queryVector === undefined
      ? compressEmbedding(await embedSearchQuery(args.query, args.signal))
      : args.queryVector;
    if (!queryVector) throw new Error('Semantic query vector unavailable.');
    const vectors = await Promise.all(
      semanticSources.map((source) => getCachedEmbedding(source.key, source.text)),
    );
    const missing = semanticSources
      .map((source, index) => ({ source, index }))
      .filter(({ index }) => !vectors[index])
      .slice(0, 50);

    if (missing.length > 0) {
      const generated = await embedDocumentChunks(
        missing.map(({ source }) => ({
          title: source.sourceKind === 'summary' ? 'Conversation summary' : source.title,
          text: source.text,
        })),
        args.signal,
      );
      const cacheEntries = missing.map(({ source }, index) => ({
        key: source.key,
        text: source.text,
        vector: compressEmbedding(generated[index] ?? []),
      }));
      await setCachedEmbeddings(cacheEntries);
      missing.forEach(({ index }, offset) => {
        vectors[index] = cacheEntries[offset]?.vector ?? null;
      });
    }

    semanticSources.forEach((source, index) => {
      const vector = vectors[index];
      if (!vector) return;
      const semantic = cosineSimilarityCompressed(queryVector, vector);
      const lexical = lexicalScore(queryTerms, source.text);
      const score = semantic * 0.8 + lexical * 0.2;
      if (score <= 0.2) return;
      candidates.push({
        sessionId: source.sessionId,
        title: source.title,
        role: source.role,
        messageIndex: source.messageIndex,
        sourceKind: source.sourceKind,
        updatedAt: source.updatedAt,
        text: source.text,
        score,
      });
    });
  } catch {
    lexicalCandidates.forEach((source) => {
      candidates.push({
        sessionId: source.sessionId,
        title: source.title,
        role: source.role,
        messageIndex: source.messageIndex,
        sourceKind: source.sourceKind,
        updatedAt: source.updatedAt,
        text: source.text,
        score: lexicalScore(queryTerms, source.text),
      });
    });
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
    .map((item) => {
      const source =
        item.sourceKind === 'summary'
          ? 'conversation summary'
          : `message ${item.messageIndex + 1}`;
      return `[Saved conversation: ${item.title} · ${source} · ${item.role}]\n${item.text}`;
    })
    .join('\n\n');
}
