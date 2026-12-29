import { getKeyRing, saveActiveSlot } from '@/state/api-keys';

export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
export const GEMINI_EMBEDDING_DIMENSIONS = 768;
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_BATCH_SIZE = 24;

type EmbeddingResponse = {
  embedding?: { values?: number[] };
  embeddings?: { values?: number[] }[];
};

export class EmbeddingRequestError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'EmbeddingRequestError';
    this.status = status;
  }
}

function normalize(values: unknown): number[] {
  // Accept any sane vector length: 768 is requested, but a model-side
  // dimensionality change should not hard-fail every embedding call.
  if (!Array.isArray(values) || values.length === 0 || values.length > 4_096) {
    throw new EmbeddingRequestError('Gemini returned an invalid embedding vector.');
  }
  const vector = values.map((value) => Number(value));
  if (vector.some((value) => !Number.isFinite(value))) {
    throw new EmbeddingRequestError('Gemini returned non-numeric embedding values.');
  }
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!magnitude) throw new EmbeddingRequestError('Gemini returned an empty embedding.');
  return vector.map((value) => value / magnitude);
}

function quantize(vector: number[]): number[] {
  return vector.map((value) => Math.max(-127, Math.min(127, Math.round(value * 127))));
}

function readError(data: unknown): string {
  if (!data || typeof data !== 'object') return 'Gemini embedding request failed.';
  const error = (data as Record<string, unknown>).error;
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === 'string') return message;
  }
  return 'Gemini embedding request failed.';
}

async function postEmbedding(
  endpoint: 'embedContent' | 'batchEmbedContents',
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<EmbeddingResponse> {
  const ring = await getKeyRing('gemini');
  const usable = ring.keys
    .map((key, index) => ({ key, slot: index + 1 }))
    .filter((item): item is { key: string; slot: number } => Boolean(item.key));
  if (usable.length === 0) {
    throw new EmbeddingRequestError('Add a Gemini API key to create semantic search embeddings.');
  }

  const startIndex = Math.max(0, usable.findIndex((item) => item.slot === ring.activeSlot));
  const ordered = [...usable.slice(startIndex), ...usable.slice(0, startIndex)];
  let lastError: EmbeddingRequestError | null = null;

  for (let index = 0; index < ordered.length; index += 1) {
    const candidate = ordered[index];
    if (!candidate) continue;
    if (signal?.aborted) throw new EmbeddingRequestError('Embedding request cancelled.');

    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${BASE_URL}/${GEMINI_EMBEDDING_MODEL}:${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': candidate.key,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await response.text();
      let data: unknown = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = raw;
      }

      if (response.ok) {
        if (index > 0) await saveActiveSlot('gemini', candidate.slot).catch(() => undefined);
        return (data ?? {}) as EmbeddingResponse;
      }

      lastError = new EmbeddingRequestError(readError(data), response.status);
      const retryable = [401, 403, 408, 429, 500, 502, 503, 504].includes(response.status);
      if (!retryable) throw lastError;
    } catch (error) {
      if (signal?.aborted) throw new EmbeddingRequestError('Embedding request cancelled.');
      if (error instanceof EmbeddingRequestError) {
        lastError = error;
        if (error.status && ![401, 403, 408, 429, 500, 502, 503, 504].includes(error.status)) {
          throw error;
        }
      } else {
        lastError = new EmbeddingRequestError(
          error instanceof Error ? error.message : 'Network error during embedding request.',
        );
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }

    if (index < ordered.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 250 * (index + 1)));
    }
  }

  throw lastError ?? new EmbeddingRequestError('No Gemini API key could complete the embedding request.');
}

/** Embeds one retrieval query using the same asymmetric-search space as documents. */
export async function embedSearchQuery(query: string, signal?: AbortSignal): Promise<number[]> {
  const result = await postEmbedding('embedContent', {
    content: {
      parts: [{ text: `task: question answering | query: ${query.slice(0, 8_000)}` }],
    },
    output_dimensionality: GEMINI_EMBEDDING_DIMENSIONS,
  }, signal);
  return normalize(result.embedding?.values);
}

/** Embeds independent document chunks in batches and returns normalized, compact vectors. */
export async function embedDocumentChunks(
  chunks: { title: string; text: string }[],
  signal?: AbortSignal,
): Promise<number[][]> {
  const result: number[][] = [];
  for (let offset = 0; offset < chunks.length; offset += MAX_BATCH_SIZE) {
    if (signal?.aborted) throw new EmbeddingRequestError('Embedding request cancelled.');
    const batch = chunks.slice(offset, offset + MAX_BATCH_SIZE);
    const response = await postEmbedding(
      'batchEmbedContents',
      {
        requests: batch.map((chunk) => ({
          model: `models/${GEMINI_EMBEDDING_MODEL}`,
          content: {
            parts: [{
              text: `title: ${chunk.title.slice(0, 180)} | text: ${chunk.text.slice(0, 8_000)}`,
            }],
          },
          output_dimensionality: GEMINI_EMBEDDING_DIMENSIONS,
        })),
      },
      signal,
    );
    const embeddings = response.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== batch.length) {
      throw new EmbeddingRequestError('Gemini returned an incomplete batch of embeddings.');
    }
    result.push(...embeddings.map((item) => normalize(item.values)));
  }
  return result;
}

/** Store unit vectors as signed int8 values to reduce local storage size. */
export function compressEmbedding(vector: number[]): number[] {
  return quantize(vector);
}

export function cosineSimilarityCompressed(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) return -1;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (!leftNorm || !rightNorm) return -1;
  return dot / Math.sqrt(leftNorm * rightNorm);
}
