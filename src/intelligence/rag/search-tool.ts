import {
  compressEmbedding,
  embedSearchQuery,
} from '@/intelligence/embeddings/gemini-embeddings';
import { recordIntelligenceIssue } from '@/intelligence/observability';
import { searchIndexedDocuments } from '@/intelligence/rag/document-store';

/**
 * Searches only the user's explicitly indexed local documents. Query embedding
 * failures are visible in diagnostics and degrade to lexical retrieval; a
 * cancelled request never silently continues as a fallback search.
 */
export async function searchIndexedKnowledge(
  query: string,
  limit = 4,
  signal?: AbortSignal,
): Promise<string> {
  const normalizedQuery = query.trim().replace(/\s+/g, ' ').slice(0, 1_000);
  if (!normalizedQuery) return '';
  if (signal?.aborted) throw new Error('Document search cancelled.');

  const safeLimit = Math.min(
    6,
    Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 4)),
  );

  let queryVector: number[] | null = null;
  try {
    queryVector = compressEmbedding(await embedSearchQuery(normalizedQuery, signal));
  } catch (error) {
    if (signal?.aborted) throw error;
    recordIntelligenceIssue('Indexed knowledge query embedding', error);
  }

  if (signal?.aborted) throw new Error('Document search cancelled.');
  return searchIndexedDocuments(normalizedQuery, safeLimit, queryVector, signal);
}
