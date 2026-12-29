import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  compressEmbedding,
  cosineSimilarityCompressed,
  embedDocumentChunks,
  embedSearchQuery,
  GEMINI_EMBEDDING_DIMENSIONS,
  GEMINI_EMBEDDING_MODEL,
} from '@/intelligence/embeddings/gemini-embeddings';

const STORAGE_KEY = '@music:ai-document-index-v1';
const CHUNK_SIZE = 1_000;
const CHUNK_OVERLAP = 140;
const MAX_DOCUMENT_CHARS = 280_000;
const MAX_STORED_CHUNKS = 500;
const STOP_WORDS = new Set([
  'the','and','for','that','this','with','from','what','when','where','which',
  'who','how','why','are','was','were','you','your','our','their','have','has',
  'had','can','could','would','should','about','into','onto','then','than',
  'there','here','also','just','please','tell','show','give','make','does',
]);

export type IndexedDocumentChunk = {
  id: string;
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

let cache: IndexedDocumentChunk[] | null = null;
let loadPromise: Promise<IndexedDocumentChunk[]> | null = null;
let loadRevision = 0;

function isChunk(value: unknown): value is IndexedDocumentChunk {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<IndexedDocumentChunk>;
  return (
    typeof item.id === 'string' &&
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

export async function loadIndexedDocuments(): Promise<IndexedDocumentChunk[]> {
  if (cache) return cache;
  if (loadPromise) return loadPromise;
  const revision = loadRevision;
  const pending = (async () => {
    let loaded: IndexedDocumentChunk[] = [];
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      loaded = Array.isArray(parsed) ? parsed.filter(isChunk).slice(-MAX_STORED_CHUNKS) : [];
    } catch {
      loaded = [];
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
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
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

async function embedAndStoreDocument(args: {
  name: string;
  sourceUri: string;
  pieces: { text: string; locator?: string }[];
}): Promise<number> {
  const revision = loadRevision;
  if (args.pieces.length === 0) throw new Error('No readable text was found in this file.');

  const current = await loadIndexedDocuments();
  // Build every vector before replacing the previous index. If Gemini fails,
  // the old working index remains intact.
  const vectors = await embedDocumentChunks(
    args.pieces.map((piece) => ({
      title: piece.locator ? `${args.name} (${piece.locator})` : args.name,
      text: piece.text,
    })),
  );
  if (vectors.length !== args.pieces.length) {
    throw new Error('Gemini did not return an embedding for every document section.');
  }
  if (revision !== loadRevision) {
    throw new Error('Document indexing was cancelled because the app data was reset.');
  }

  const documentId = `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = Date.now();
  const nextDocument = args.pieces.map((piece, chunkIndex): IndexedDocumentChunk => ({
    id: `${documentId}_${chunkIndex}`,
    documentId,
    name: args.name.slice(0, 180),
    sourceUri: args.sourceUri,
    chunkIndex,
    totalChunks: args.pieces.length,
    createdAt,
    text: piece.text,
    ...(piece.locator ? { locator: piece.locator } : {}),
    embedding: compressEmbedding(vectors[chunkIndex] ?? []),
    embeddingModel: GEMINI_EMBEDDING_MODEL,
    embeddingDimensions: GEMINI_EMBEDDING_DIMENSIONS,
  }));

  const retained = current.filter((chunk) => chunk.sourceUri !== args.sourceUri);
  const nextCache = [...retained, ...nextDocument].slice(-MAX_STORED_CHUNKS);
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(nextCache));
  cache = nextCache;
  return nextDocument.length;
}

/** Index only after the user explicitly chooses "Add to AI knowledge". */
export async function indexDocumentText(args: {
  name: string;
  sourceUri: string;
  text: string;
}): Promise<number> {
  const cleanText = args.text.trim();
  if (!cleanText) throw new Error('This file does not contain extractable text.');
  const pieces = splitText(cleanText);
  if (pieces.length === 0) throw new Error('No readable text was found in this file.');
  return embedAndStoreDocument({
    name: args.name,
    sourceUri: args.sourceUri,
    pieces: pieces.map((text) => ({ text })),
  });
}

/** Index pre-sectioned text, preserving page/section labels on retrieved chunks. */
export async function indexDocumentSections(args: {
  name: string;
  sourceUri: string;
  sections: IndexedDocumentSection[];
}): Promise<number> {
  const pieces: { text: string; locator?: string }[] = [];
  let remainingChars = MAX_DOCUMENT_CHARS;
  for (const section of args.sections) {
    if (remainingChars <= 0) break;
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
  if (pieces.length === 0) throw new Error('No readable text was found in this file.');
  return embedAndStoreDocument({
    name: args.name,
    sourceUri: args.sourceUri,
    pieces,
  });
}

export async function isDocumentIndexed(sourceUri: string): Promise<boolean> {
  const documents = await loadIndexedDocuments();
  return documents.some((chunk) => chunk.sourceUri === sourceUri);
}

export async function removeIndexedDocument(sourceUri: string): Promise<void> {
  const documents = await loadIndexedDocuments();
  cache = documents.filter((chunk) => chunk.sourceUri !== sourceUri);
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
}

/** Clears both persisted and in-memory document knowledge during app reset. */
export async function clearIndexedDocuments(): Promise<void> {
  loadRevision += 1;
  cache = [];
  loadPromise = null;
  await AsyncStorage.removeItem(STORAGE_KEY);
}

function terms(value: string): string[] {
  return value
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((part) => part.replace(/^[.,!?;:()[\]{}"']+|[.,!?;:()[\]{}"']+$/g, ''))
    .filter((part) => part.length > 1 && !STOP_WORDS.has(part));
}

/** Local lexical document retrieval v1; semantic embeddings can replace ranking later. */
export async function searchIndexedDocuments(
  query: string,
  limit = 4,
  suppliedQueryVector?: number[] | null,
): Promise<string> {
  if (!query.trim()) return '';
  const documents = await loadIndexedDocuments();
  if (documents.length === 0) return '';

  const queryTerms = [...new Set(terms(query))];
  let queryVector: number[] | null = suppliedQueryVector ?? null;
  if (
    suppliedQueryVector === undefined &&
    documents.some((chunk) => chunk.embedding?.length === GEMINI_EMBEDDING_DIMENSIONS)
  ) {
    try {
      queryVector = compressEmbedding(await embedSearchQuery(query));
    } catch {
      // Offline, quota, or key errors fall back to lexical retrieval.
    }
  }

  const ranked = documents
    .map((chunk) => {
      const content = chunk.text.toLocaleLowerCase();
      const chunkTerms = new Set(terms(chunk.text));
      const matches = queryTerms.filter((term) => chunkTerms.has(term)).length;
      const lexicalScore =
        queryTerms.length > 0
          ? matches / queryTerms.length +
            (queryTerms.length > 1 && content.includes(queryTerms.join(' ')) ? 0.3 : 0)
          : 0;
      const semanticScore =
        queryVector && chunk.embedding?.length === queryVector.length
          ? cosineSimilarityCompressed(queryVector, chunk.embedding)
          : -1;
      const score =
        semanticScore >= 0
          ? semanticScore * 0.8 + Math.min(1, lexicalScore) * 0.2
          : lexicalScore;
      return { chunk, score, matches };
    })
    .filter((item) => item.score > 0 || item.matches > 0)
    .sort((a, b) => b.score - a.score || b.chunk.createdAt - a.chunk.createdAt)
    .slice(0, limit);

  return ranked
    .map(({ chunk }) => {
      const location =
        chunk.locator ?? `section ${chunk.chunkIndex + 1}/${chunk.totalChunks}`;
      return `[Indexed document: ${chunk.name} · ${location}]\n${chunk.text}`;
    })
    .join('\n\n');
}
