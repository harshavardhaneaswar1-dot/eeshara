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

const STOP_WORDS = new Set([
  'the','and','for','that','this','with','from','what','when','where','which',
  'who','how','why','are','was','were','you','your','our','their','have','has',
  'had','can','could','would','should','about','into','onto','then','than',
  'there','here','also','just','please','tell','show','give','make','does',
]);

function terms(value: string): string[] {
  return value
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((part) => part.replace(/^[.,!?;:()[\]{}"']+|[.,!?;:()[\]{}"']+$/g, ''))
    .filter((part) => part.length > 1 && !STOP_WORDS.has(part));
}

/** Semantic memory retrieval with a lexical fallback when Gemini is unavailable. */
export async function retrieveRelevantMemories(
  notes: MemoryNote[],
  query: string,
  limit = 5,
  suppliedQueryVector?: number[] | null,
  signal?: AbortSignal,
): Promise<string> {
  if (!query.trim() || notes.length === 0) return '';
  const queryTerms = [...new Set(terms(query))];
  const lexical = notes.map((note) => {
    const noteTerms = new Set(terms(note.text));
    const matches = queryTerms.filter((term) => noteTerms.has(term)).length;
    return { note, matches, lexicalScore: queryTerms.length ? matches / queryTerms.length : 0 };
  });

  try {
    const queryVector = suppliedQueryVector === undefined
      ? compressEmbedding(await embedSearchQuery(query, signal))
      : suppliedQueryVector;
    if (!queryVector) throw new Error('Semantic query vector unavailable.');
    const vectors = await Promise.all(
      notes.map((note) => getCachedEmbedding(`memory:${note.id}`, note.text)),
    );
    const missing = notes
      .map((note, index) => ({ note, index }))
      .filter(({ index }) => !vectors[index]);

    if (missing.length > 0) {
      const generated = await embedDocumentChunks(
        missing.map(({ note }) => ({ title: 'User memory', text: note.text })),
        signal,
      );
      const cacheEntries = missing.map(({ note }, index) => ({
        key: `memory:${note.id}`,
        text: note.text,
        vector: compressEmbedding(generated[index] ?? []),
      }));
      await setCachedEmbeddings(cacheEntries);
      missing.forEach(({ index }, offset) => {
        vectors[index] = cacheEntries[offset]?.vector ?? null;
      });
    }

    return notes
      .map((note, index) => {
        const vector = vectors[index];
        const lexicalScore = lexical[index]?.lexicalScore ?? 0;
        const semanticScore = vector
          ? cosineSimilarityCompressed(queryVector, vector)
          : -1;
        return {
          note,
          score: semanticScore >= 0
            ? semanticScore * 0.8 + lexicalScore * 0.2
            : lexicalScore,
        };
      })
      .filter((item) => item.score > 0.15)
      .sort((a, b) => b.score - a.score || b.note.createdAt - a.note.createdAt)
      .slice(0, limit)
      .map(({ note }) => `- ${note.text}`)
      .join('\n');
  } catch {
    return lexical
      .filter((item) => item.matches > 0)
      .sort((a, b) => b.lexicalScore - a.lexicalScore || b.note.createdAt - a.note.createdAt)
      .slice(0, limit)
      .map(({ note }) => `- ${note.text}`)
      .join('\n');
  }
}
