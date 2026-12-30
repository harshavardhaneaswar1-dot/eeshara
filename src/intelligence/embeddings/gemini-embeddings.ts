import { getKeyRing } from '@/state/api-keys';

export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
export const GEMINI_EMBEDDING_FALLBACK_MODEL = 'gemini-embedding-001';
export const GEMINI_EMBEDDING_DIMENSIONS = 768;
export const GEMINI_EMBEDDING_PRIMARY_TOKEN_TARGET = 7_000;
export const GEMINI_EMBEDDING_FALLBACK_TOKEN_TARGET = 1_000;
export const GEMINI_EMBEDDING_MAX_WORKERS = 25;
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_BATCH_SIZE = 24;
const RETRYABLE_STATUS = [401, 403, 408, 429, 500, 502, 503, 504];
type EmbeddingModel = typeof GEMINI_EMBEDDING_MODEL | typeof GEMINI_EMBEDDING_FALLBACK_MODEL;
type EmbeddingResponse = { embedding?: { values?: number[] }; embeddings?: { values?: number[] }[] };
export type ModelEmbedding = { vector: number[]; model: EmbeddingModel; dimensions: number };

// Independent in-process round-robin cursors: one for each model. The cursor
// advances after every successful request, not only after a failure.
const keyCursors = new Map<EmbeddingModel, number>();

export class EmbeddingRequestError extends Error {
  readonly status?: number;
  readonly model?: string;
  constructor(message: string, status?: number, model?: string) {
    super(message);
    this.name = 'EmbeddingRequestError';
    this.status = status;
    this.model = model;
  }
}

function normalize(values: unknown): number[] {
  if (!Array.isArray(values) || values.length === 0 || values.length > 4_096) {
    throw new EmbeddingRequestError('Gemini returned an invalid embedding vector.');
  }
  const vector = values.map(Number);
  if (vector.some((value) => !Number.isFinite(value))) {
    throw new EmbeddingRequestError('Gemini returned non-numeric embedding values.');
  }
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!magnitude) throw new EmbeddingRequestError('Gemini returned an empty embedding.');
  return vector.map((value) => value / magnitude);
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
  model: EmbeddingModel,
  endpoint: 'embedContent' | 'batchEmbedContents',
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<EmbeddingResponse> {
  const ring = await getKeyRing('gemini');
  const usable = ring.keys.map((key, index) => ({ key, slot: index + 1 }))
    .filter((item): item is { key: string; slot: number } => Boolean(item.key));
  if (!usable.length) throw new EmbeddingRequestError('Add a Gemini API key to create semantic search embeddings.', undefined, model);

  const cursor = keyCursors.get(model) ?? 0;
  const ordered = usable.map((_, index) => usable[(cursor + index) % usable.length]!).filter(Boolean);
  let lastError: EmbeddingRequestError | null = null;
  for (let index = 0; index < ordered.length; index += 1) {
    const candidate = ordered[index]!;
    if (signal?.aborted) throw new EmbeddingRequestError('Embedding request cancelled.', undefined, model);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${BASE_URL}/${model}:${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': candidate.key },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await response.text();
      let data: unknown = null;
      try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
      if (response.ok) {
        keyCursors.set(model, (cursor + index + 1) % usable.length);
        return (data ?? {}) as EmbeddingResponse;
      }
      lastError = new EmbeddingRequestError(readError(data), response.status, model);
      if (!RETRYABLE_STATUS.includes(response.status)) throw lastError;
    } catch (error) {
      if (signal?.aborted) throw new EmbeddingRequestError('Embedding request cancelled.', undefined, model);
      if (error instanceof EmbeddingRequestError) {
        lastError = error;
        if (error.status && !RETRYABLE_STATUS.includes(error.status)) throw error;
      } else {
        lastError = new EmbeddingRequestError(error instanceof Error ? error.message : 'Network error during embedding request.', undefined, model);
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
      if (index < ordered.length - 1) await new Promise((resolve) => setTimeout(resolve, Math.min(2_000, 250 * (index + 1))));
  }
  throw lastError ?? new EmbeddingRequestError('No Gemini API key could complete the embedding request.', undefined, model);
}

function queryBody(query: string): Record<string, unknown> {
  return {
    content: { parts: [{ text: `task: question answering | query: ${query.slice(0, 4_000)}` }] },
    output_dimensionality: GEMINI_EMBEDDING_DIMENSIONS,
  };
}

export async function embedSearchQueryForModel(
  query: string,
  model: EmbeddingModel,
  signal?: AbortSignal,
): Promise<number[]> {
  const result = await postEmbedding(model, 'embedContent', queryBody(query), signal);
  return normalize(result.embedding?.values);
}

/** Primary-model query helper retained for existing callers and caches. */
export async function embedSearchQuery(query: string, signal?: AbortSignal): Promise<number[]> {
  // Keep this compatibility helper pinned to the primary vector space. RAG
  // document search explicitly queries every model space represented in storage.
  return embedSearchQueryForModel(query, GEMINI_EMBEDDING_MODEL, signal);
}

/**
 * Embed chunks with automatic model failover. Each model has an independent
 * key cursor and vector metadata is returned per chunk so callers never mix
 * vectors from different model spaces.
 */
export async function embedDocumentChunksWithModel(
  chunks: { title: string; text: string }[],
  signal?: AbortSignal,
): Promise<ModelEmbedding[]> {
  const result: ModelEmbedding[] = [];
  let activeModel: EmbeddingModel = GEMINI_EMBEDDING_MODEL;
  for (let offset = 0; offset < chunks.length;) {
    if (signal?.aborted) throw new EmbeddingRequestError('Embedding request cancelled.');
    const batch = chunks.slice(offset, offset + MAX_BATCH_SIZE);
    const buildBody = (model: EmbeddingModel): Record<string, unknown> => ({
      requests: batch.map((chunk) => ({
        model: `models/${model}`,
        content: { parts: [{ text: `title: ${chunk.title.slice(0, 180)} | text: ${chunk.text.slice(0, model === GEMINI_EMBEDDING_MODEL ? 28_000 : 4_000)}` }] },
        output_dimensionality: GEMINI_EMBEDDING_DIMENSIONS,
      })),
    });
    try {
      const response = await postEmbedding(activeModel, 'batchEmbedContents', buildBody(activeModel), signal);
      if (!Array.isArray(response.embeddings) || response.embeddings.length !== batch.length) {
        throw new EmbeddingRequestError('Gemini returned an incomplete batch of embeddings.', undefined, activeModel);
      }
      result.push(...response.embeddings.map((item) => {
        const vector = normalize(item.values);
        return { vector, model: activeModel, dimensions: vector.length };
      }));
      offset += batch.length;
    } catch (error) {
      if (signal?.aborted || activeModel === GEMINI_EMBEDDING_FALLBACK_MODEL) throw error;
      // Transfer this pending batch and every later batch to the fallback model.
      activeModel = GEMINI_EMBEDDING_FALLBACK_MODEL;
    }
  }
  return result;
}

/** Compatibility API for memory/conversation caches pinned to the primary vector space. */
export async function embedDocumentChunks(
  chunks: { title: string; text: string }[],
  signal?: AbortSignal,
): Promise<number[][]> {
  const result: number[][] = [];
  for (let offset = 0; offset < chunks.length; offset += MAX_BATCH_SIZE) {
    if (signal?.aborted) throw new EmbeddingRequestError('Embedding request cancelled.');
    const batch = chunks.slice(offset, offset + MAX_BATCH_SIZE);
    const response = await postEmbedding(GEMINI_EMBEDDING_MODEL, 'batchEmbedContents', {
      requests: batch.map((chunk) => ({
        model: `models/${GEMINI_EMBEDDING_MODEL}`,
        content: { parts: [{ text: `title: ${chunk.title.slice(0, 180)} | text: ${chunk.text.slice(0, 28_000)}` }] },
        output_dimensionality: GEMINI_EMBEDDING_DIMENSIONS,
      })),
    }, signal);
    if (!Array.isArray(response.embeddings) || response.embeddings.length !== batch.length) {
      throw new EmbeddingRequestError('Gemini returned an incomplete batch of embeddings.', undefined, GEMINI_EMBEDDING_MODEL);
    }
    result.push(...response.embeddings.map((item) => normalize(item.values)));
  }
  return result;
}

export function compressEmbedding(vector: number[]): number[] {
  return vector.map((value) => Math.max(-127, Math.min(127, Math.round(value * 127))));
}

export function cosineSimilarityCompressed(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) return -1;
  let dot = 0; let leftNorm = 0; let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0; const b = right[index] ?? 0;
    dot += a * b; leftNorm += a * a; rightNorm += b * b;
  }
  if (!leftNorm || !rightNorm) return -1;
  return dot / Math.sqrt(leftNorm * rightNorm);
}
