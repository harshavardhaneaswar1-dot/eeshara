import type { MemoryNote } from '@/state/memory';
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
} from '@/intelligence/retrieval/lexical';

/** Semantic memory retrieval with a lexical fallback when Gemini is unavailable. */
export async function retrieveRelevantMemories(
  notes: MemoryNote[],
  query: string,
  limit = 5,
  suppliedQueryVector?: number[] | null,
  signal?: AbortSignal,
): Promise<string> {
  if (!query.trim() || notes.length === 0) return '';
  const lexicalQuery = buildLexicalQuery(query);
  const lexical = notes.map((note) => {
    const score = lexicalScore(lexicalQuery, note.text);
    return { note, lexicalScore: score };
  });

  const lexicalOnly = () =>
    lexical
      .filter((item) => item.lexicalScore > 0)
      .sort(
        (a, b) =>
          b.lexicalScore - a.lexicalScore || b.note.createdAt - a.note.createdAt,
      )
      .slice(0, limit)
      .map(({ note }) => `- ${note.text}`)
      .join('\n');

  let queryVector: number[] | null = suppliedQueryVector ?? null;
  if (suppliedQueryVector === undefined) {
    try {
      queryVector = compressEmbedding(await embedSearchQuery(query, signal));
    } catch (error) {
      if (!signal?.aborted) recordIntelligenceIssue('Memory search embedding', error);
      return lexicalOnly();
    }
  }
  if (!queryVector) return lexicalOnly();

  const vectors = await Promise.all(
    notes.map((note) =>
      getCachedEmbedding(`memory:${note.id}`, note.text).catch(() => null),
    ),
  );
  const missing = notes
    .map((note, index) => ({ note, index }))
    .filter(({ index }) => !vectors[index]);

  if (missing.length > 0) {
    try {
      const generated = await embedDocumentChunks(
        missing.map(({ note }) => ({ title: 'User memory', text: note.text })),
        signal,
      );
      const cacheEntries = missing
        .map(({ note }, index) => ({
          key: `memory:${note.id}`,
          text: note.text,
          vector: compressEmbedding(generated[index] ?? []),
        }))
        .filter((entry) => entry.vector.length > 0);
      missing.forEach(({ index }, offset) => {
        vectors[index] = cacheEntries[offset]?.vector ?? null;
      });
      if (cacheEntries.length > 0) {
        await setCachedEmbeddings(cacheEntries).catch((error) => {
          recordIntelligenceIssue('Memory embedding cache write', error);
        });
      }
    } catch (error) {
      // Cached vectors remain usable; notes without vectors fall back to lexical.
      if (!signal?.aborted) recordIntelligenceIssue('Memory chunk embeddings', error);
    }
  }

  return notes
    .map((note, index) => {
      const vector = vectors[index];
      const lexicalScoreValue = lexical[index]?.lexicalScore ?? 0;
      const semanticScore = vector
        ? cosineSimilarityCompressed(queryVector as number[], vector)
        : -1;
      const score =
        semanticScore >= 0
          ? combineHybridScore(semanticScore, lexicalScoreValue)
          : lexicalScoreValue;
      const keep =
        lexicalScoreValue > 0 ||
        (semanticScore >= MIN_SEMANTIC_ONLY_SCORE && score > 0);
      return { note, score, keep };
    })
    .filter((item) => item.keep)
    .sort((a, b) => b.score - a.score || b.note.createdAt - a.note.createdAt)
    .slice(0, limit)
    .map(({ note }) => `- ${note.text}`)
    .join('\n');
}
