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
import { recordIntelligenceIssue } from '@/intelligence/observability';
import {
  buildLexicalQuery,
  combineHybridScore,
  lexicalScore,
  MIN_SEMANTIC_ONLY_SCORE,
  type LexicalQuery,
} from '@/intelligence/retrieval/lexical';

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

type ConversationSource = {
  key: string;
  sessionId: string;
  title: string;
  updatedAt: number;
  role: 'user' | 'assistant';
  messageIndex: number;
  sourceKind: 'message' | 'summary';
  text: string;
};

const RECENT_MESSAGES_PER_SESSION = 10;
const MAX_MESSAGES_PER_SESSION = 200;
const MAX_LEXICAL_CANDIDATES = 30;
const MAX_RECENT_SEMANTIC_POOL = 40;
const MAX_SEMANTIC_SOURCES = 50;

function toExcerpt(source: ConversationSource, score: number): RetrievedConversationExcerpt {
  return {
    sessionId: source.sessionId,
    title: source.title,
    role: source.role,
    messageIndex: source.messageIndex,
    sourceKind: source.sourceKind,
    updatedAt: source.updatedAt,
    text: source.text,
    score,
  };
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
  /** Stored index of activeMessages[0] within the active session. */
  activeMessageOffset?: number;
  limit?: number;
  queryVector?: number[] | null;
  signal?: AbortSignal;
}): Promise<RetrievedConversationExcerpt[]> {
  if (!args.query.trim()) return [];
  const lexicalQuery: LexicalQuery = buildLexicalQuery(args.query);
  const activeCutoff = Math.max(0, args.activeMessages.length - 20);
  const activeOffset = Math.max(0, Math.floor(args.activeMessageOffset ?? 0));

  const sources: ConversationSource[] = [];
  const sessionSummaries: ConversationSource[] = [];
  const recentBySession: ConversationSource[] = [];

  for (const session of args.sessions) {
    if (session.id !== args.activeSessionId && session.summary?.text.trim()) {
      const summarySource: ConversationSource = {
        key: `conversation-summary:${session.id}`,
        sessionId: session.id,
        title: session.title,
        updatedAt: session.updatedAt,
        role: 'assistant',
        messageIndex: -1,
        sourceKind: 'summary',
        text: session.summary.text.slice(0, 6_000),
      };
      sources.push(summarySource);
      sessionSummaries.push(summarySource);
    }

    const isActive = session.id === args.activeSessionId;
    const messages = isActive ? args.activeMessages : session.messages;
    const endIndex = isActive ? activeCutoff : messages.length;
    const startIndex = Math.max(0, endIndex - MAX_MESSAGES_PER_SESSION);
    const sessionRecent: ConversationSource[] = [];
    for (let index = startIndex; index < endIndex; index += 1) {
      const message = messages[index];
      if (!message?.text.trim()) continue;
      const storedIndex = isActive ? activeOffset + index : index;
      const source: ConversationSource = {
        key: `conversation-message:${session.id}:${storedIndex}`,
        sessionId: session.id,
        title: isActive ? 'Current conversation' : session.title,
        updatedAt: session.updatedAt,
        role: message.role === 'user' ? 'user' : 'assistant',
        messageIndex: storedIndex,
        sourceKind: 'message',
        text: message.text.replace(/\s+/g, ' ').trim().slice(0, 1_200),
      };
      sources.push(source);
      sessionRecent.push(source);
    }
    // Keep a fair recent pool per conversation instead of letting the single
    // most recently updated session fill the whole semantic candidate list.
    recentBySession.push(...sessionRecent.slice(-RECENT_MESSAGES_PER_SESSION));
  }

  const lexicalCandidates = sources
    .map((source) => ({ source, score: lexicalScore(lexicalQuery, source.text) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.source.updatedAt - a.source.updatedAt)
    .slice(0, MAX_LEXICAL_CANDIDATES);

  const recentMessagePool = recentBySession
    .sort((a, b) => b.updatedAt - a.updatedAt || b.messageIndex - a.messageIndex)
    .slice(0, MAX_RECENT_SEMANTIC_POOL);

  const semanticByKey = new Map<string, ConversationSource>();
  for (const source of [
    ...sessionSummaries.slice(0, MAX_SEMANTIC_SOURCES),
    ...lexicalCandidates.map((item) => item.source),
    ...recentMessagePool,
  ]) {
    if (semanticByKey.size >= MAX_SEMANTIC_SOURCES) break;
    if (!semanticByKey.has(source.key)) semanticByKey.set(source.key, source);
  }
  const semanticSources = [...semanticByKey.values()];

  // Lexical hits are always kept regardless of whether embeddings succeed.
  const best = new Map<string, { source: ConversationSource; score: number }>();
  for (const item of lexicalCandidates) {
    best.set(item.source.key, { source: item.source, score: item.score });
  }

  let queryVector: number[] | null = args.queryVector ?? null;
  if (args.queryVector === undefined) {
    try {
      queryVector = compressEmbedding(await embedSearchQuery(args.query, args.signal));
    } catch (error) {
      queryVector = null;
      if (!args.signal?.aborted) {
        recordIntelligenceIssue('Conversation search embedding', error);
      }
    }
  }

  if (queryVector && semanticSources.length > 0) {
    const vectors = await Promise.all(
      semanticSources.map((source) =>
        getCachedEmbedding(source.key, source.text).catch(() => null),
      ),
    );
    const missing = semanticSources
      .map((source, index) => ({ source, index }))
      .filter(({ index }) => !vectors[index]);

    if (missing.length > 0) {
      try {
        const generated = await embedDocumentChunks(
          missing.map(({ source }) => ({
            title: source.sourceKind === 'summary' ? 'Conversation summary' : source.title,
            text: source.text,
          })),
          args.signal,
        );
        const cacheEntries = missing
          .map(({ source }, index) => ({
            key: source.key,
            text: source.text,
            vector: compressEmbedding(generated[index] ?? []),
          }))
          .filter((entry) => entry.vector.length > 0);
        missing.forEach(({ index }, offset) => {
          vectors[index] = cacheEntries[offset]?.vector ?? null;
        });
        if (cacheEntries.length > 0) {
          await setCachedEmbeddings(cacheEntries).catch((error) => {
            recordIntelligenceIssue('Conversation embedding cache write', error);
          });
        }
      } catch (error) {
        // Keep whatever cached vectors we already resolved; skip the rest.
        if (!args.signal?.aborted) {
          recordIntelligenceIssue('Conversation chunk embeddings', error);
        }
      }
    }

    semanticSources.forEach((source, index) => {
      const vector = vectors[index];
      if (!vector) return;
      const semantic = cosineSimilarityCompressed(queryVector as number[], vector);
      const lexical = lexicalScore(lexicalQuery, source.text);
      if (lexical === 0 && semantic < MIN_SEMANTIC_ONLY_SCORE) return;
      const score = combineHybridScore(semantic, lexical);
      const existing = best.get(source.key);
      if (!existing || score > existing.score) {
        best.set(source.key, { source, score });
      }
    });
  }

  return [...best.values()]
    .map(({ source, score }) => toExcerpt(source, score))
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
