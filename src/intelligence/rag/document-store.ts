import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  compressEmbedding,
  cosineSimilarityCompressed,
  embedDocumentChunksWithModel,
  embedSearchQueryForModel,
  GEMINI_EMBEDDING_DIMENSIONS,
  GEMINI_EMBEDDING_FALLBACK_MODEL,
  GEMINI_EMBEDDING_MODEL,
} from '@/intelligence/embeddings/gemini-embeddings';
import { recordIntelligenceIssue } from '@/intelligence/observability';
import {
  buildLexicalQuery,
  combineHybridScore,
  lexicalScore,
  MIN_SEMANTIC_ONLY_SCORE,
} from '@/intelligence/retrieval/lexical';

const LEGACY_INDEX_KEY = '@music:ai-document-index-v1';
const INDEX_KEY = '@music:ai-document-index-v2';
const DOC_KEY_PREFIX = '@music:ai-doc:';
const PDF_CHECKPOINT_PREFIX = '@music:ai-pdf-checkpoint-v1:';
const MAX_PDF_CHECKPOINTS = 8;
let pdfCheckpointWriteQueue: Promise<void> = Promise.resolve();

export type PdfExtractionCheckpoint = {
  sections: IndexedDocumentSection[];
  coveredPages: number[];
};

type StoredPdfExtractionCheckpoint = PdfExtractionCheckpoint & {
  version: 1;
  fingerprint: string;
  pageCount: number;
  updatedAt: number;
};

function pdfCheckpointKey(fingerprint: string): string {
  return PDF_CHECKPOINT_PREFIX + fingerprint;
}

function parsePdfCheckpoint(value: unknown): StoredPdfExtractionCheckpoint | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<StoredPdfExtractionCheckpoint>;
  if (
    item.version !== 1 ||
    typeof item.fingerprint !== 'string' ||
    typeof item.pageCount !== 'number' ||
    typeof item.updatedAt !== 'number' ||
    !Array.isArray(item.sections) ||
    !Array.isArray(item.coveredPages)
  ) return null;
  const sections = item.sections.filter((section): section is IndexedDocumentSection =>
    Boolean(section && typeof section === 'object' &&
      typeof (section as IndexedDocumentSection).text === 'string' &&
      ((section as IndexedDocumentSection).locator === undefined ||
        typeof (section as IndexedDocumentSection).locator === 'string')),
  );
  const coveredPages = item.coveredPages.filter(
    (page): page is number =>
      Number.isInteger(page) && page >= 1 && page <= item.pageCount!,
  );
  return {
    version: 1,
    fingerprint: item.fingerprint,
    pageCount: item.pageCount,
    updatedAt: item.updatedAt,
    sections,
    coveredPages: [...new Set(coveredPages)].sort((a, b) => a - b),
  };
}

/** Loads partial PDF text only when the content hash and page count match. */
export async function loadPdfExtractionCheckpoint(
  fingerprint: string,
  pageCount: number,
): Promise<PdfExtractionCheckpoint | null> {
  await pdfCheckpointWriteQueue.catch(() => undefined);
  try {
    const key = pdfCheckpointKey(fingerprint);
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      await AsyncStorage.removeItem(key).catch(() => undefined);
      return null;
    }
    const checkpoint = parsePdfCheckpoint(parsed);
    if (
      !checkpoint ||
      checkpoint.fingerprint !== fingerprint ||
      checkpoint.pageCount !== pageCount
    ) {
      await AsyncStorage.removeItem(key).catch(() => undefined);
      return null;
    }
    return { sections: checkpoint.sections, coveredPages: checkpoint.coveredPages };
  } catch (error) {
    recordIntelligenceIssue('PDF checkpoint read', error);
    return null;
  }
}

/**
 * Merges each completed page range into a local checkpoint. Writes are
 * serialized and merged so concurrent retries cannot overwrite completed pages.
 */
export function savePdfExtractionCheckpoint(
  fingerprint: string,
  pageCount: number,
  sections: IndexedDocumentSection[],
  coveredPages: number[],
): Promise<void> {
  const task = pdfCheckpointWriteQueue.then(async () => {
    const key = pdfCheckpointKey(fingerprint);
    let existing: StoredPdfExtractionCheckpoint | null = null;
    try {
      const raw = await AsyncStorage.getItem(key);
      if (raw) existing = parsePdfCheckpoint(JSON.parse(raw));
    } catch {
      existing = null;
    }
    if (existing && (existing.fingerprint !== fingerprint || existing.pageCount !== pageCount)) {
      existing = null;
    }

    const sectionMap = new Map<string, IndexedDocumentSection>();
    for (const section of existing?.sections ?? []) {
      sectionMap.set((section.locator ?? '') + '\u0000' + section.text, section);
    }
    for (const section of sections) {
      sectionMap.set((section.locator ?? '') + '\u0000' + section.text, section);
    }
    const pages = new Set(existing?.coveredPages ?? []);
    for (const page of coveredPages) {
      if (Number.isInteger(page) && page >= 1 && page <= pageCount) pages.add(page);
    }
    const checkpoint: StoredPdfExtractionCheckpoint = {
      version: 1,
      fingerprint,
      pageCount,
      updatedAt: Date.now(),
      sections: [...sectionMap.values()],
      coveredPages: [...pages].sort((a, b) => a - b),
    };
    await AsyncStorage.setItem(key, JSON.stringify(checkpoint));

    // Keep abandoned partial imports bounded; newest eight remain resumable.
    try {
      const allKeys = await AsyncStorage.getAllKeys?.();
      const otherKeys = Array.isArray(allKeys)
        ? allKeys.filter((candidate) =>
            candidate.startsWith(PDF_CHECKPOINT_PREFIX) && candidate !== key,
          )
        : [];
      if (otherKeys.length + 1 > MAX_PDF_CHECKPOINTS) {
        const values = await AsyncStorage.multiGet(otherKeys);
        const oldest = values
          .map(([candidate, raw]) => {
            let updatedAt = 0;
            try {
              updatedAt = parsePdfCheckpoint(raw ? JSON.parse(raw) : null)?.updatedAt ?? 0;
            } catch {
              updatedAt = 0;
            }
            return { key: candidate, updatedAt };
          })
          .sort((a, b) => a.updatedAt - b.updatedAt);
        const removeCount = otherKeys.length + 1 - MAX_PDF_CHECKPOINTS;
        await Promise.all(
          oldest.slice(0, removeCount).map(({ key: staleKey }) =>
            AsyncStorage.removeItem(staleKey).catch(() => undefined),
          ),
        );
      }
    } catch {
      // Pruning is best effort; checkpoint durability takes priority.
    }
  });
  pdfCheckpointWriteQueue = task.catch(() => undefined);
  return task;
}

/** Removes a completed PDF checkpoint after its indexed chunks are durable. */
export function clearPdfExtractionCheckpoint(fingerprint: string): Promise<void> {
  const task = pdfCheckpointWriteQueue.then(() =>
    AsyncStorage.removeItem(pdfCheckpointKey(fingerprint)),
  );
  pdfCheckpointWriteQueue = task.catch(() => undefined);
  return task;
}

const CHUNK_SIZE = 1_000;
const CHUNK_OVERLAP = 140;
// No arbitrary app-side document or chunk-count ceiling. Device/storage limits
// remain the practical boundary; writes are still atomic per document.
export const MAX_DOCUMENT_CHARS = Number.MAX_SAFE_INTEGER;
export const MAX_STORED_CHUNKS = Number.MAX_SAFE_INTEGER;

export type IndexedDocumentChunk = {
  documentId: string;
  name: string;
  sourceUri: string;
  chunkIndex: number;
  totalChunks: number;
  createdAt: number;
  text: string;
  /** Source location when known, e.g. "page 4" for a PDF section. */
  locator?: string;
  /** Quantized Gemini Embedding 2 vector; raw source text remains authoritative. */
  embedding?: number[];
  embeddingModel?: string;
  embeddingDimensions?: number;
};

export type IndexedDocumentSummary = {
  id: string;
  name: string;
  sourceUri: string;
  chunkCount: number;
  createdAt: number;
};

type StoredDocumentMeta = IndexedDocumentSummary;

let cache: IndexedDocumentChunk[] | null = null;
let loadPromise: Promise<IndexedDocumentChunk[]> | null = null;
let loadRevision = 0;
let mutationQueue: Promise<unknown> = Promise.resolve();
const knownDocumentIds = new Set<string>();

function enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
  const run = mutationQueue.then(task, task);
  mutationQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function documentKey(documentId: string): string {
  return `${DOC_KEY_PREFIX}${documentId}`;
}

function isChunk(value: unknown): value is IndexedDocumentChunk {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<IndexedDocumentChunk>;
  return (
    typeof item.documentId === 'string' &&
    typeof item.name === 'string' &&
    typeof item.sourceUri === 'string' &&
    typeof item.chunkIndex === 'number' &&
    typeof item.totalChunks === 'number' &&
    typeof item.createdAt === 'number' &&
    typeof item.text === 'string' &&
    (item.locator === undefined || typeof item.locator === 'string') &&
    (item.embedding === undefined ||
      (Array.isArray(item.embedding) &&
        item.embedding.every((value) => Number.isInteger(value) && value >= -127 && value <= 127))) &&
    (item.embeddingModel === undefined || typeof item.embeddingModel === 'string') &&
    (item.embeddingDimensions === undefined || typeof item.embeddingDimensions === 'number')
  );
}

function isStoredMeta(value: unknown): value is StoredDocumentMeta {
  if (!value || typeof value !== 'object') return false;
  const meta = value as Partial<StoredDocumentMeta>;
  return (
    typeof meta.id === 'string' &&
    typeof meta.name === 'string' &&
    typeof meta.sourceUri === 'string' &&
    typeof meta.chunkCount === 'number' &&
    typeof meta.createdAt === 'number'
  );
}

function summarizeDocuments(chunks: IndexedDocumentChunk[]): IndexedDocumentSummary[] {
  const byDocument = new Map<string, IndexedDocumentSummary>();
  for (const chunk of chunks) {
    const existing = byDocument.get(chunk.documentId);
    if (existing) {
      existing.chunkCount += 1;
      existing.createdAt = Math.min(existing.createdAt, chunk.createdAt);
    } else {
      byDocument.set(chunk.documentId, {
        id: chunk.documentId,
        name: chunk.name,
        sourceUri: chunk.sourceUri,
        chunkCount: 1,
        createdAt: chunk.createdAt,
      });
    }
  }
  return [...byDocument.values()].sort((a, b) => a.createdAt - b.createdAt);
}

function parseChunkPayload(raw: string | null): IndexedDocumentChunk[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isChunk) : [];
  } catch {
    return [];
  }
}

async function readDocumentPayloads(
  metas: StoredDocumentMeta[],
): Promise<readonly (readonly [string, string | null])[]> {
  const keys = metas.map((meta) => documentKey(meta.id));
  if (keys.length === 0) return [];
  if (typeof AsyncStorage.multiGet === 'function') {
    return AsyncStorage.multiGet(keys);
  }
  return Promise.all(
    keys.map(async (key) => [key, await AsyncStorage.getItem(key)] as const),
  );
}

async function migrateLegacyDocuments(chunks: IndexedDocumentChunk[]): Promise<void> {
  try {
    const metas = summarizeDocuments(chunks);
    const writes: Promise<void>[] = [];
    for (const meta of metas) {
      const documentChunks = chunks.filter((chunk) => chunk.documentId === meta.id);
      writes.push(AsyncStorage.setItem(documentKey(meta.id), JSON.stringify(documentChunks)));
    }
    await Promise.all(writes);
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(metas));
    for (const meta of metas) knownDocumentIds.add(meta.id);
    await AsyncStorage.removeItem(LEGACY_INDEX_KEY).catch(() => undefined);
  } catch (error) {
    // Keep the legacy payload intact and continue from the in-memory copy.
    recordIntelligenceIssue('Document index migration', error);
  }
}

export async function loadIndexedDocuments(): Promise<IndexedDocumentChunk[]> {
  if (cache) return cache;
  if (loadPromise) return loadPromise;
  const revision = loadRevision;
  const pending = (async () => {
    let loaded: IndexedDocumentChunk[] = [];
    try {
      const rawIndex = await AsyncStorage.getItem(INDEX_KEY);
      if (rawIndex) {
        let parsedIndex: unknown = [];
        try {
          parsedIndex = JSON.parse(rawIndex);
        } catch {
          parsedIndex = [];
        }
        const metas = Array.isArray(parsedIndex) ? parsedIndex.filter(isStoredMeta) : [];
        metas.forEach((meta) => knownDocumentIds.add(meta.id));
        const pairs = await readDocumentPayloads(metas);
        for (const [, value] of pairs) {
          loaded.push(...parseChunkPayload(value));
        }
      } else {
        const legacyRaw = await AsyncStorage.getItem(LEGACY_INDEX_KEY);
        if (legacyRaw) {
          const parsed: unknown = JSON.parse?.(legacyRaw);
          loaded = Array.isArray(parsed) ? parsed.filter(isChunk) : [];
          if (loaded.length > 0 && revision === loadRevision) {
            await migrateLegacyDocuments(loaded);
          }
        }
      }
    } catch (error) {
      loaded = [];
      recordIntelligenceIssue('Document index load', error);
    }
    // A reset that happened during the read wins over this stale result.
    if (revision === loadRevision) cache = loaded;
    return cache ?? [];
  })();
  loadPromise = pending;
  try {
    return await pending;
  } finally {
    if (loadPromise === pending) loadPromise = null;
  }
}

export type IndexedDocumentSection = {
  text: string;
  /** Source location when known, e.g. "page 4" for a PDF section. */
  locator?: string;
};

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitCleanText(clean: string): string[] {
  if (!clean) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    const end = Math.min(clean.length, start + CHUNK_SIZE);
    const candidate = clean.slice(start, end);
    const boundary = end < clean.length ? candidate.lastIndexOf('\n') : -1;
    const safeEnd = boundary > CHUNK_SIZE * 0.55 ? start + boundary : end;
    const chunk = clean.slice(start, safeEnd).trim();
    if (chunk) chunks.push(chunk);
    if (safeEnd >= clean.length) break;
    start = Math.max(start + 1, safeEnd - CHUNK_OVERLAP);
  }
  return chunks;
}

function splitText(text: string): string[] {
  return splitCleanText(normalizeText(text).slice(0, MAX_DOCUMENT_CHARS));
}

const MAX_DOCUMENT_CHARS_LABEL = MAX_DOCUMENT_CHARS.toLocaleString('en-US');

async function embedAndStoreDocument(args: {
  name: string;
  sourceUri: string;
  pieces: { text: string; locator?: string }[];
  signal?: AbortSignal;
  onNotice?: (message: string) => void;
}): Promise<number> {
  const revision = loadRevision;
  if (args.pieces.length === 0) throw new Error('No readable text was found in this file.');
  if (args.pieces.length > MAX_STORED_CHUNKS) {
    throw new Error(
      `This file needs ${args.pieces.length} sections, which is more than the ${MAX_STORED_CHUNKS}-section AI limit.`,
    );
  }

  await loadIndexedDocuments();
  if (revision !== loadRevision) {
    throw new Error('Document indexing was cancelled because the app data was reset.');
  }

  // Build every vector before touching the stored index. If Gemini fails, the
  // previous working index remains intact.
  let embeddings: Awaited<ReturnType<typeof embedDocumentChunksWithModel>>;
  try {
    embeddings = await embedDocumentChunksWithModel(
      args.pieces.map((piece) => ({
        title: piece.locator ? args.name + ' (' + piece.locator + ')' : args.name,
        text: piece.text,
      })),
      args.signal,
    );
  } catch (error) {
    if (!args.signal?.aborted && !(error instanceof Error && /cancelled/i.test(error.message))) {
      recordIntelligenceIssue('Document chunk embeddings', error);
    }
    throw error;
  }
  if (args.signal?.aborted) throw new Error('Document indexing was cancelled.');
  if (embeddings.length !== args.pieces.length) {
    const error = new Error('Gemini did not return an embedding for every document section.');
    recordIntelligenceIssue('Document embedding validation', error);
    throw error;
  }
  if (revision !== loadRevision) {
    throw new Error('Document indexing was cancelled because the app data was reset.');
  }

  return enqueueMutation(async () => {
    if (revision !== loadRevision) {
      throw new Error('Document indexing was cancelled because the app data was reset.');
    }
    const current = await loadIndexedDocuments();
    const documentId = `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const createdAt = Date.now();
    const nextDocument = args.pieces.map((piece, chunkIndex): IndexedDocumentChunk => ({
      documentId,
      name: args.name.slice(0, 180),
      sourceUri: args.sourceUri,
      chunkIndex,
      totalChunks: args.pieces.length,
      createdAt,
      text: piece.text,
      ...(piece.locator ? { locator: piece.locator } : {}),
      embedding: compressEmbedding(embeddings[chunkIndex]?.vector ?? []),
      embeddingModel: embeddings[chunkIndex]?.model ?? GEMINI_EMBEDDING_MODEL,
      embeddingDimensions: embeddings[chunkIndex]?.dimensions ?? GEMINI_EMBEDDING_DIMENSIONS,
    }));

    const replacedIds = new Set(
      current.filter((chunk) => chunk.sourceUri === args.sourceUri).map((chunk) => chunk.documentId),
    );
    const withoutSame = current.filter((chunk) => chunk.sourceUri !== args.sourceUri);

    // Enforce the section cap by evicting whole oldest documents instead of
    // slicing chunks, which used to leave stale counts and half-indexed files.
    const byDocument = new Map<string, { id: string; createdAt: number; chunks: number }>();
    for (const chunk of withoutSame) {
      const existing = byDocument.get(chunk.documentId);
      if (existing) existing.chunks += 1;
      else {
        byDocument.set(chunk.documentId, {
          id: chunk.documentId,
          createdAt: chunk.createdAt,
          chunks: 1,
        });
      }
    }
    const orderedDocuments = [...byDocument.values()].sort(
      (a, b) => a.createdAt - b.createdAt,
    );
    let totalChunks = withoutSame.length;
    const evictedIds: string[] = [];
    while (
      orderedDocuments.length > 0 &&
      totalChunks + nextDocument.length > MAX_STORED_CHUNKS
    ) {
      const oldest = orderedDocuments.shift();
      if (!oldest) break;
      totalChunks -= oldest.chunks;
      evictedIds.push(oldest.id);
    }
    if (totalChunks + nextDocument.length > MAX_STORED_CHUNKS) {
      throw new Error(
        `This file needs ${nextDocument.length} sections, which does not fit within the ${MAX_STORED_CHUNKS}-section AI limit.`,
      );
    }

    const evictedSet = new Set(evictedIds);
    const retained = withoutSame.filter((chunk) => !evictedSet.has(chunk.documentId));
    const nextCache = [...retained, ...nextDocument];
    const nextMetas = summarizeDocuments(nextCache);
    const obsoleteIds = new Set<string>([...replacedIds, ...evictedIds]);
    obsoleteIds.delete(documentId);

    // Write the document payload first, then the index that references it.
    await AsyncStorage.setItem(documentKey(documentId), JSON.stringify(nextDocument));
    try {
      await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(nextMetas));
    } catch (error) {
      await AsyncStorage.removeItem(documentKey(documentId)).catch(() => undefined);
      throw error;
    }
    if (revision !== loadRevision) {
      await AsyncStorage.removeItem(documentKey(documentId)).catch(() => undefined);
      await AsyncStorage.removeItem(INDEX_KEY).catch(() => undefined);
      throw new Error('Document indexing was cancelled because the app data was reset.');
    }
    knownDocumentIds.add(documentId);
    for (const obsoleteId of obsoleteIds) {
      knownDocumentIds.delete(obsoleteId);
      await AsyncStorage.removeItem(documentKey(obsoleteId)).catch(() => undefined);
    }
    await AsyncStorage.removeItem(LEGACY_INDEX_KEY).catch(() => undefined);
    cache = nextCache;

    if (evictedIds.length > 0) {
      args.onNotice?.(
        `Removed ${evictedIds.length} older indexed document${evictedIds.length === 1 ? '' : 's'} to stay within the ${MAX_STORED_CHUNKS}-section AI limit.`,
      );
    }
    return nextDocument.length;
  });
}

/** Index only after the user explicitly chooses "Add to AI knowledge". */
export async function indexDocumentText(args: {
  name: string;
  sourceUri: string;
  text: string;
  signal?: AbortSignal;
  onNotice?: (message: string) => void;
}): Promise<number> {
  const cleanText = args.text.trim();
  if (!cleanText) throw new Error('This file does not contain extractable text.');
  if (cleanText.length > MAX_DOCUMENT_CHARS) {
    args.onNotice?.(
      `Only the first ${MAX_DOCUMENT_CHARS_LABEL} characters of this file were indexed.`,
    );
  }
  const pieces = splitText(cleanText);
  if (pieces.length === 0) throw new Error('No readable text was found in this file.');
  return embedAndStoreDocument({
    name: args.name,
    sourceUri: args.sourceUri,
    pieces: pieces.map((text) => ({ text })),
    signal: args.signal,
    onNotice: args.onNotice,
  });
}

/** Index pre-sectioned text, preserving page/section labels on retrieved chunks. */
export async function indexDocumentSections(args: {
  name: string;
  sourceUri: string;
  sections: IndexedDocumentSection[];
  signal?: AbortSignal;
  onNotice?: (message: string) => void;
}): Promise<number> {
  const pieces: { text: string; locator?: string }[] = [];
  let remainingChars = MAX_DOCUMENT_CHARS;
  let truncated = false;
  for (const section of args.sections) {
    if (remainingChars <= 0) {
      truncated = true;
      break;
    }
    const clean = normalizeText(section.text).slice(0, remainingChars);
    if (!clean) continue;
    const parts = splitCleanText(clean);
    parts.forEach((text, partIndex) => {
      const locator = section.locator
        ? parts.length > 1
          ? `${section.locator} · part ${partIndex + 1}/${parts.length}`
          : section.locator
        : undefined;
      pieces.push(locator ? { text, locator } : { text });
    });
    remainingChars -= clean.length;
  }
  if (truncated) {
    args.onNotice?.(
      `Only the first ${MAX_DOCUMENT_CHARS_LABEL} characters of this file were indexed.`,
    );
  }
  if (pieces.length === 0) throw new Error('No readable text was found in this file.');
  return embedAndStoreDocument({
    name: args.name,
    sourceUri: args.sourceUri,
    pieces,
    signal: args.signal,
    onNotice: args.onNotice,
  });
}

export async function isDocumentIndexed(sourceUri: string): Promise<boolean> {
  const documents = await loadIndexedDocuments();
  return documents.some((chunk) => chunk.sourceUri === sourceUri);
}

/** Lists indexed documents so they can be reviewed and removed from the app. */
export async function listIndexedDocuments(): Promise<IndexedDocumentSummary[]> {
  const chunks = await loadIndexedDocuments();
  return summarizeDocuments(chunks).sort((a, b) => b.createdAt - a.createdAt);
}

/** Quantized embedding payload size per source URI, in bytes. */
export async function getIndexedDocumentEmbeddingSizes(): Promise<Record<string, number>> {
  const chunks = await loadIndexedDocuments();
  const sizes: Record<string, number> = {};
  for (const chunk of chunks) sizes[chunk.sourceUri] = (sizes[chunk.sourceUri] ?? 0) + (chunk.embedding?.length ?? 0);
  return sizes;
}

export async function removeIndexedDocument(sourceUri: string): Promise<void> {
  await enqueueMutation(async () => {
    const revision = loadRevision;
    const documents = await loadIndexedDocuments();
    if (revision !== loadRevision) return;
    const removed = documents.filter((chunk) => chunk.sourceUri === sourceUri);
    if (removed.length === 0) return;
    const next = documents.filter((chunk) => chunk.sourceUri !== sourceUri);
    const nextMetas = summarizeDocuments(next);
    if (next.length === 0) {
      await AsyncStorage.removeItem(INDEX_KEY);
    } else {
      await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(nextMetas));
    }
    if (revision !== loadRevision) {
      await AsyncStorage.removeItem(INDEX_KEY).catch(() => undefined);
      return;
    }
    cache = next;
    const removedIds = new Set(removed.map((chunk) => chunk.documentId));
    for (const documentId of removedIds) {
      knownDocumentIds.delete(documentId);
      await AsyncStorage.removeItem(documentKey(documentId)).catch(() => undefined);
    }
  });
}

/** Clears both persisted and in-memory document knowledge during app reset. */
export async function clearIndexedDocuments(): Promise<void> {
  loadRevision += 1;
  cache = [];
  loadPromise = null;
  await pdfCheckpointWriteQueue.catch(() => undefined);
  const keys = new Set<string>([INDEX_KEY, LEGACY_INDEX_KEY]);
  for (const id of knownDocumentIds) keys.add(documentKey(id));
  knownDocumentIds.clear();
  try {
    const allKeys = await AsyncStorage.getAllKeys?.();
    if (Array.isArray(allKeys)) {
      for (const key of allKeys) {
        if (key.startsWith(DOC_KEY_PREFIX) || key.startsWith(PDF_CHECKPOINT_PREFIX)) keys.add(key);
      }
    }
  } catch {
    // Best effort — tracked ids above are still removed.
  }
  await Promise.all([...keys].map((key) => AsyncStorage.removeItem(key).catch(() => undefined)));
}

/** Local lexical + semantic document retrieval. */
export async function searchIndexedDocuments(
  query: string,
  limit = 4,
  suppliedQueryVector?: number[] | null,
  signal?: AbortSignal,
): Promise<string> {
  if (!query.trim()) return '';
  const documents = await loadIndexedDocuments();
  if (documents.length === 0) return '';

  const lexicalQuery = buildLexicalQuery(query);
  const queryVectors = new Map<string, number[]>();
  const storedModels = new Set(
    documents
      .filter((chunk) => (chunk.embedding?.length ?? 0) > 0)
      .map((chunk) => chunk.embeddingModel ?? GEMINI_EMBEDDING_MODEL),
  );
  if (suppliedQueryVector) queryVectors.set(GEMINI_EMBEDDING_MODEL, suppliedQueryVector);
  for (const model of suppliedQueryVector === null ? [] : storedModels) {
    if (queryVectors.has(model)) continue;
    try {
      const vector = await embedSearchQueryForModel(
        query,
        model === GEMINI_EMBEDDING_FALLBACK_MODEL ? GEMINI_EMBEDDING_FALLBACK_MODEL : GEMINI_EMBEDDING_MODEL,
        signal,
      );
      queryVectors.set(model, compressEmbedding(vector));
    } catch (error) {
      // A failed model space falls back to lexical scoring; other spaces remain usable.
      recordIntelligenceIssue('Document search embedding (' + model + ')', error);
    }
  }

function hasAdjacentChunkOverlap(
  left: IndexedDocumentChunk,
  right: IndexedDocumentChunk,
): boolean {
  if (left.sourceUri !== right.sourceUri || Math.abs(left.chunkIndex - right.chunkIndex) !== 1) {
    return false;
  }
  const earlier = left.chunkIndex < right.chunkIndex ? left : right;
  const later = left.chunkIndex < right.chunkIndex ? right : left;
  const maxOverlap = Math.min(240, earlier.text.length, later.text.length);
  for (let length = maxOverlap; length >= 80; length -= 1) {
    const suffix = earlier.text.slice(-length).replace(/\s+/g, ' ').trim();
    const prefix = later.text.slice(0, length).replace(/\s+/g, ' ').trim();
    if (suffix.length >= 80 && suffix === prefix) return true;
  }
  return false;
}

  const ranked = documents
    .map((chunk) => {
      const lexical = lexicalScore(lexicalQuery, chunk.text);
      const model = chunk.embeddingModel ?? GEMINI_EMBEDDING_MODEL;
      const queryVector = queryVectors.get(model);
      const semantic =
        queryVector && chunk.embedding?.length === queryVector.length &&
        (chunk.embeddingDimensions === undefined || chunk.embeddingDimensions === queryVector.length)
          ? cosineSimilarityCompressed(queryVector, chunk.embedding)
          : -1;
      const score =
        semantic >= 0 ? combineHybridScore(semantic, lexical) : lexical;
      return { chunk, score, lexical, semantic };
    })
    .filter(
      (item) =>
        item.lexical > 0 ||
        (item.semantic >= MIN_SEMANTIC_ONLY_SCORE && item.score > 0),
    )
    .sort((a, b) => b.score - a.score || b.chunk.createdAt - a.chunk.createdAt);

  const selected: typeof ranked = [];
  const maxResults = Math.max(0, Math.floor(limit));
  if (maxResults === 0) return '';
  for (const item of ranked) {
    if (selected.some((kept) => hasAdjacentChunkOverlap(kept.chunk, item.chunk))) continue;
    selected.push(item);
    if (selected.length >= maxResults) break;
  }

  return selected
    .map(({ chunk }) => {
      const location =
        chunk.locator ?? `section ${chunk.chunkIndex + 1}/${chunk.totalChunks}`;
      return `[Indexed document: ${chunk.name} · ${location}]\n${chunk.text}`;
    })
    .join('\n\n');
}
