const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const CryptoJS = require('crypto-js');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

async function makePdf(pageCount) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pageCount; index += 1) {
    const page = doc.addPage([200, 300]);
    page.drawText(`Sample page ${index + 1}`, { x: 20, y: 250, size: 12, font });
  }
  return doc.save();
}

function loadTsModule(relativePath, mocks = {}, globals = {}) {
  const filename = path.join(root, relativePath);
  const source = fs.readFileSync(filename, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  const sandbox = {
    module,
    exports: module.exports,
    require(id) {
      if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
      throw new Error('Unexpected test dependency: ' + id + ' in ' + relativePath);
    },
    setTimeout,
    clearTimeout,
    AbortController,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    console,
    ...globals,
  };
  vm.runInNewContext(compiled, sandbox, { filename });
  return module.exports;
}

function makeVector(first, second = 0) {
  const vector = new Array(768).fill(0);
  vector[0] = first;
  vector[1] = second;
  return vector;
}

function makeStorage() {
  const values = new Map();
  return {
    values,
    async getItem(key) { return values.has(key) ? values.get(key) : null; },
    async setItem(key, value) { values.set(key, value); },
    async removeItem(key) { values.delete(key); },
    async multiRemove(keys) { keys.forEach((key) => values.delete(key)); },
    async multiGet(keys) { return keys.map((key) => [key, values.has(key) ? values.get(key) : null]); },
    async getAllKeys() { return [...values.keys()]; },
  };
}

function makeDeferredReadStorage() {
  let resolveRead;
  return {
    getItem() {
      return new Promise((resolve) => { resolveRead = resolve; });
    },
    async setItem() {},
    async removeItem() {},
    async multiRemove() {},
    async multiGet() { return []; },
    resolveRead(value) { resolveRead(value); },
  };
}

async function main() {
  const retrievalQueryBuilder = loadTsModule('src/intelligence/retrieval/query-context.ts');
  assert.equal(
    retrievalQueryBuilder.buildRetrievalQuery('Explain vector databases and embeddings in detail.', []),
    'Explain vector databases and embeddings in detail.',
    'standalone questions should not be padded with unrelated history',
  );
  const followUpQuery = retrievalQueryBuilder.buildRetrievalQuery('What about its limitations?', [
    { role: 'user', text: 'Explain vector databases.' },
    { role: 'assistant', text: 'They store vector representations for similarity search.' },
  ]);
  assert.match(followUpQuery, /User: Explain vector databases/);
  assert.match(followUpQuery, /Current user question: What about its limitations\?/);

  const lexical = loadTsModule('src/intelligence/retrieval/lexical.ts');
  const knowledgeGraph = loadTsModule('src/intelligence/retrieval/knowledge-graph.ts', {
    '@/intelligence/retrieval/lexical': lexical,
  });
  const graph = knowledgeGraph.buildLightweightKnowledgeGraph([
    'Vector databases connect embeddings with semantic retrieval and document search.',
    'Vector retrieval uses embeddings to find related documents.',
  ]);
  assert.ok(graph.nodes.length > 0, 'knowledge graph should build bounded term nodes');
  assert.ok(graph.edges.length > 0, 'knowledge graph should retain co-occurrence relationships');
  const expandedGraphQuery = knowledgeGraph.expandQueryFromGraph('vector', graph, 3);
  assert.notEqual(expandedGraphQuery, 'vector', 'graph should suggest terms linked to the query');
  assert.ok(expandedGraphQuery.length <= 200, 'graph expansion should remain compact');

  const evidenceVerifier = loadTsModule('src/intelligence/retrieval/evidence-verifier.ts', {
    '@/intelligence/retrieval/lexical': lexical,
  });
  const supportedEvidence = evidenceVerifier.verifyRetrievalEvidence('vector database embeddings', [
    { id: 'doc:1', kind: 'document', title: 'Vectors', text: 'Vector databases store embeddings for semantic retrieval.', score: 0 },
  ]);
  assert.equal(supportedEvidence.status, 'supported', 'matching evidence should pass retrieval support checks');
  const emptyEvidence = evidenceVerifier.verifyRetrievalEvidence('unrelated query', []);
  assert.equal(emptyEvidence.status, 'insufficient', 'empty evidence must never be marked supported');

  let orchestratedMemoryCalls = 0;
  let orchestratedDocumentCalls = 0;
  const orchestrator = loadTsModule('src/intelligence/retrieval/orchestrator.ts', {
    '@/intelligence/embeddings/gemini-embeddings': {
      compressEmbedding: vector => vector,
      embedSearchQuery: async () => [1, 2, 3],
    },
    '@/intelligence/memory/retriever': {
      retrieveRelevantMemories: async () => { orchestratedMemoryCalls += 1; return '- vector graph'; },
    },
    '@/intelligence/retrieval/conversation-retriever': {
      formatConversationExcerpts: () => '',
      retrieveConversationExcerpts: async () => [],
    },
    '@/intelligence/rag/document-store': {
      searchIndexedDocuments: async () => { orchestratedDocumentCalls += 1; return ''; },
    },
    '@/intelligence/observability': { recordIntelligenceIssue() {} },
    '@/intelligence/retrieval/knowledge-graph': knowledgeGraph,
    '@/intelligence/retrieval/evidence-verifier': evidenceVerifier,
  });
  const orchestrated = await orchestrator.orchestrateRetrieval({
    query: 'vector database embeddings semantic',
    memoryNotes: [{ id: 'm1', text: 'vector graph', createdAt: 1 }],
    sessions: [],
    activeSessionId: 'active',
    activeMessages: [],
  });
  assert.equal(orchestrated.secondPassUsed, true, 'weak evidence should trigger the bounded graph retry');
  assert.equal(orchestratedMemoryCalls, 2, 'agentic retrieval must stop after one retry');
  assert.equal(orchestratedDocumentCalls, 2, 'document retrieval must stop after one retry');
  assert.ok(orchestrated.expandedQuery?.includes('graph'), 'retry query should use a graph-connected term');

  const knowledgeCalls = [];
  const knowledgeIssues = [];
  let failKnowledgeQueryEmbedding = false;
  const knowledgeSearch = loadTsModule(
    'src/intelligence/rag/search-tool.ts',
    {
      '@/intelligence/embeddings/gemini-embeddings': {
        compressEmbedding: (vector) => vector.map((value) => Math.round(value * 10)),
        embedSearchQuery: async (query) => {
          if (failKnowledgeQueryEmbedding) throw new Error('simulated embedding quota failure');
          return [0.1, 0.2, 0.3];
        },
      },
      '@/intelligence/observability': {
        recordIntelligenceIssue: (source, error) => knowledgeIssues.push({ source, error }),
      },
      '@/intelligence/rag/document-store': {
        searchIndexedDocuments: async (query, limit, vector, signal) => {
          knowledgeCalls.push({ query, limit, vector, signal });
          return 'Indexed excerpt from Biology.pdf · page 3';
        },
      },
    },
  );
  const extractedSources = knowledgeSearch.extractIndexedDocumentSources(
    '[Indexed document: Biology.pdf, page 1]\\nExcerpt A\\n' +
    '[Indexed document: Biology.pdf, page 1]\\nDuplicate excerpt\\n' +
    '[Indexed document: Chemistry.pdf, page 3]\\nExcerpt B',
  );
  assert.equal(extractedSources.length, 2);
  assert.equal(extractedSources[0].title, 'Biology.pdf, page 1');
  assert.equal(extractedSources[1].title, 'Chemistry.pdf, page 3');
  const knowledgeResult = await knowledgeSearch.searchIndexedKnowledge('  plant   cell structures  ', 99);
  assert.match(knowledgeResult, /Biology\.pdf/);
  assert.equal(knowledgeCalls[0].query, 'plant cell structures');
  assert.equal(knowledgeCalls[0].limit, 6, 'knowledge search limits must be capped');
  assert.deepEqual(Array.from(knowledgeCalls[0].vector), [1, 2, 3]);
  failKnowledgeQueryEmbedding = true;
  const lexicalKnowledgeResult = await knowledgeSearch.searchIndexedKnowledge('plant cells', 0);
  assert.match(lexicalKnowledgeResult, /Biology\.pdf/);
  assert.equal(knowledgeCalls[1].limit, 1, 'knowledge search limits must have a minimum of one');
  assert.equal(knowledgeCalls[1].vector, null,
    'embedding failures should fall back to lexical document search');
  assert.equal(knowledgeIssues[0].source, 'Indexed knowledge query embedding');
  const callsBeforeEmptyKnowledgeQuery = knowledgeCalls.length;
  assert.equal(await knowledgeSearch.searchIndexedKnowledge('   '), '');
  assert.equal(knowledgeCalls.length, callsBeforeEmptyKnowledgeQuery,
    'an empty knowledge query should not reach the index');
  const cancelledKnowledge = new AbortController();
  cancelledKnowledge.abort();
  await assert.rejects(
    knowledgeSearch.searchIndexedKnowledge('plant cells', 4, cancelledKnowledge.signal),
    /cancelled/i,
  );
  assert.equal(knowledgeCalls.length, callsBeforeEmptyKnowledgeQuery,
    'cancelled knowledge searches must not fall back to lexical search');

  const metricsStorage = makeStorage();
  const aiMetrics = loadTsModule(
    'src/intelligence/metrics.ts',
    { '@react-native-async-storage/async-storage': metricsStorage },
  );
  await aiMetrics.recordIntelligenceMetric({
    success: true,
    durationMs: 1200,
    retrievalMs: 180,
    promptTokensEstimate: 540,
    retrievedTokensEstimate: 120,
    summarySavingsTokensEstimate: 80,
    completionTokensEstimate: 90,
    providerAttempts: [
      { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { provider: 'freeai', model: 'backup-route' },
    ],
    model: 'gemini-3.5-flash-lite',
    memoryFacts: 2,
    conversationExcerpts: 1,
    documentChunks: 3,
    conversationRelevance: 0.72,
    attachmentCount: 0,
    // Unknown or sensitive fields must be dropped by the storage normalizer.
    promptText: 'private user prompt must not be stored',
    apiKey: 'secret-test-key',
    rawError: 'provider response with private content',
  });
  const storedMetrics = await aiMetrics.getIntelligenceMetrics();
  assert.equal(storedMetrics.length, 1);
  assert.equal(storedMetrics[0].success, true);
  assert.equal(storedMetrics[0].promptTokensEstimate, 540);
  assert.equal(storedMetrics[0].providerAttempts.length, 2);
  assert.equal(storedMetrics[0].conversationRelevance, 0.72);
  assert.equal(Object.prototype.hasOwnProperty.call(storedMetrics[0], 'promptText'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(storedMetrics[0], 'apiKey'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(storedMetrics[0], 'rawError'), false);
  await aiMetrics.recordIntelligenceMetric({
    success: false,
    durationMs: 300,
    retrievalMs: 80,
    promptTokensEstimate: 200,
    retrievedTokensEstimate: 0,
    summarySavingsTokensEstimate: 0,
    completionTokensEstimate: 0,
    providerAttempts: [{ provider: 'gemini', model: 'gemini-3.5-flash-lite' }],
    memoryFacts: 0,
    conversationExcerpts: 0,
    documentChunks: 0,
    conversationRelevance: null,
    attachmentCount: 0,
    failureKind: 'request_error',
  });
  const newestMetrics = await aiMetrics.getIntelligenceMetrics();
  assert.equal(newestMetrics.length, 2);
  assert.equal(newestMetrics[0].failureKind, 'request_error');
  await aiMetrics.clearIntelligenceMetrics();
  assert.equal((await aiMetrics.getIntelligenceMetrics()).length, 0,
    'clearing AI telemetry must remove all local metrics');

  const budget = loadTsModule('src/intelligence/compression/context-budget.ts');
  const messages = (count, size = 16) =>
    Array.from({ length: count }, (_, index) => ({
      role: index % 2 ? 'bot' : 'user',
      text: 'x'.repeat(size),
    }));

  assert.equal(budget.estimateTextTokens('12345'), 2);
  const exactlyRecent = budget.assessCompression(messages(20, 6000));
  assert.equal(exactlyRecent.shouldCompress, false, 'the protected 20 must not be summarized');
  const overThreshold = budget.assessCompression(messages(21, 6000));
  assert.equal(overThreshold.shouldCompress, true, 'older messages should trigger at 70%');
  assert.equal(overThreshold.protectedStart, 1);
  assert.equal(overThreshold.uncoveredMessages.length, 1);
  const covered = budget.assessCompression(messages(30, 16), '', 5);
  assert.equal(covered.uncoveredMessages.length, 5, 'already covered messages must not be summarized twice');
  const fallbackInput = messages(25, 16);
  const fallback = budget.buildFallbackHistory(fallbackInput, 1900);
  assert.equal(fallback.length, 25, 'fallback must include older turns that fit the budget');
  assert.equal(fallback[0], fallbackInput[0], 'fallback must preserve original message objects');
  let fallbackOverflow = null;
  const tightFallback = budget.buildFallbackHistory(fallbackInput, 7990, (details) => { fallbackOverflow = details; });
  assert.equal(tightFallback.length, 20, 'fallback must preserve the latest 20 messages even when context is tight');
  assert.equal(tightFallback[0], fallbackInput[5], 'tight fallback keeps the latest 20 original objects');
  assert.equal(fallbackOverflow.protectedMessageCount, 20, 'overflow reports protected message count');
  assert.equal(fallbackOverflow.requiredTokens, 160, 'overflow reports required tokens');
  assert.equal(fallbackOverflow.availableTokens, 10, 'overflow reports available tokens');

  const evaluation = loadTsModule('src/intelligence/evaluation/index.ts');
  assert.equal(evaluation.recallAtK(['a', 'b'], ['b', 'c'], 2), 0.5);
  assert.equal(evaluation.meanReciprocalRank(['a', 'b'], [['c', 'a'], ['b']]), 0.75);

  const optimizer = loadTsModule(
    'src/intelligence/optimization/context-optimizer.ts',
    { '@/intelligence/compression/context-budget': budget },
  );
  const optimized = optimizer.optimizeContextParts({
    summary: 's'.repeat(4000),
    memory: 'm'.repeat(2000),
    retrieved: 'r'.repeat(2000),
    documents: 'd'.repeat(2000),
  });
  assert.ok(optimized.summary.length <= optimizer.CONTEXT_PART_TOKEN_LIMITS.summary * 4);
  assert.ok(optimized.memory.length <= optimizer.CONTEXT_PART_TOKEN_LIMITS.memory * 4);
  assert.ok(optimized.retrieved.length <= optimizer.CONTEXT_PART_TOKEN_LIMITS.retrieved * 4);
  assert.ok(optimized.documents.length <= optimizer.CONTEXT_PART_TOKEN_LIMITS.documents * 4);

  const observabilityStub = { recordIntelligenceIssue: () => undefined };
  assert.equal(
    lexical.lexicalTerms('what is the capital of france', { distinct: true }).join(' '),
    'capital france',
    'common English stop words must be removed from queries',
  );
  assert.ok(
    lexical.lexicalScore(
      lexical.buildLexicalQuery('capital of france'),
      'The capital of France is Paris.',
    ) > 0.5,
    'the phrase bonus must fire for a verbatim phrase',
  );
  assert.equal(
    lexical.lexicalTerms('songs', { distinct: true })[0],
    lexical.lexicalTerms('song', { distinct: true })[0],
    'simple plural stemming must unify singular and plural terms',
  );
  const blocks = ['[Indexed document: Big.pdf · page 1]\n' + 'First body. '.repeat(80), '[Indexed document: Big.pdf · page 2]\n' + 'Second body. '.repeat(80)].join('\n\n');
  const optimizedDocs = optimizer.optimizeContextParts({ documents: blocks });
  assert.match(optimizedDocs.documents, /^\[Indexed document: Big\.pdf · page 1\]/, 'citation header must be preserved');
  assert.ok(optimizedDocs.documents.length <= optimizer.CONTEXT_PART_TOKEN_LIMITS.documents * 4);
  const surrogate = optimizer.optimizeContextParts({ summary: '😀'.repeat(4000) });
  assert.equal(surrogate.summary.includes('\uFFFD'), false);
  assert.equal(/[\uD800-\uDBFF]$/.test(surrogate.summary), false, 'truncation must not split a surrogate pair');

  const storage = makeStorage();
  const asyncStorage = storage;
  const apiKeys = {
    getKeyRing: async () => ({ keys: ['test-key'], activeSlot: 1 }),
    saveActiveSlot: async () => undefined,
  };
  let fetchCalls = [];
  const embeddingModule = loadTsModule(
    'src/intelligence/embeddings/gemini-embeddings.ts',
    { '@/state/api-keys': apiKeys },
    {
      fetch: async (url, init) => {
        fetchCalls.push({ url, init, body: JSON.parse(init.body) });
        if (url.endsWith(':embedContent')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ embedding: { values: makeVector(0.5, 0.25) } }),
          };
        }
        const requests = JSON.parse(init.body).requests;
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            embeddings: requests.map(() => ({ values: makeVector(0.5, 0.25) })),
          }),
        };
      },
    },
  );

  const queryVector = await embeddingModule.embedSearchQuery('find a saved project');
  assert.equal(queryVector.length, 768);
  assert.ok(fetchCalls[0].url.includes('/models/gemini-embedding-2:embedContent'));
  assert.equal(fetchCalls[0].init.headers['x-goog-api-key'], 'test-key');
  assert.match(fetchCalls[0].body.content.parts[0].text, /^task: question answering \| query:/);
  assert.equal(fetchCalls[0].body.output_dimensionality, 768);

  const batch = await embeddingModule.embedDocumentChunks([
    { title: 'Notes', text: 'First document chunk' },
    { title: 'Notes', text: 'Second document chunk' },
  ]);
  assert.equal(batch.length, 2);
  assert.equal(batch[0].length, 768);
  assert.equal(fetchCalls[1].url.endsWith(':batchEmbedContents'), true);
  assert.equal(fetchCalls[1].body.requests.length, 2);
  assert.equal(fetchCalls[1].body.requests[0].model, 'models/gemini-embedding-2');
  assert.match(fetchCalls[1].body.requests[0].content.parts[0].text, /^title: Notes \| text:/);
  assert.equal(embeddingModule.cosineSimilarityCompressed(
    embeddingModule.compressEmbedding(makeVector(1)),
    embeddingModule.compressEmbedding(makeVector(1)),
  ), 1);
  assert.equal(embeddingModule.cosineSimilarityCompressed(
    embeddingModule.compressEmbedding(makeVector(1)),
    embeddingModule.compressEmbedding(makeVector(0, 1)),
  ), 0);

  const failoverCalls = [];
  const failoverModule = loadTsModule(
    'src/intelligence/embeddings/gemini-embeddings.ts',
    { '@/state/api-keys': { getKeyRing: async () => ({ keys: ['key-a', 'key-b', 'key-c'], activeSlot: 1 }) } },
    {
      fetch: async (url, init) => {
        failoverCalls.push({ url, key: init.headers['x-goog-api-key'] });
        if (url.includes('/gemini-embedding-2:')) {
          return { ok: false, status: 503, text: async () => JSON.stringify({ error: { message: 'primary unavailable' } }) };
        }
        const requests = JSON.parse(init.body).requests;
        return { ok: true, status: 200, text: async () => JSON.stringify({
          embeddings: requests.map(() => ({ values: makeVector(0.5, 0.25) })),
        }) };
      },
    },
  );
  const failoverVectors = await failoverModule.embedDocumentChunksWithModel([
    { title: 'Failover fixture', text: 'fallback chunk' },
  ]);
  assert.equal(failoverVectors.length, 1);
  assert.equal(failoverVectors[0].model, 'gemini-embedding-001',
    'all primary-key failures must transfer pending chunks to the fallback model');
  assert.deepEqual(failoverCalls.slice(0, 3).map((call) => call.key), ['key-a', 'key-b', 'key-c'],
    'the primary model must try every configured key before failing over');
  assert.ok(failoverCalls[3].url.includes('/gemini-embedding-001:'),
    'the fallback model must use its own model endpoint');

  const cache = loadTsModule(
    'src/intelligence/embeddings/embedding-cache.ts',
    {
      '@react-native-async-storage/async-storage': asyncStorage,
      './gemini-embeddings': { GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2' },
    },
  );
  const cachedVector = new Array(768).fill(12);
  await cache.setCachedEmbeddings([{ key: 'memory:test', text: 'stable fact', vector: cachedVector }]);
  assert.equal((await cache.getCachedEmbedding('memory:test', 'stable fact')).length, 768);
  assert.equal(await cache.getCachedEmbedding('memory:test', 'changed fact'), null);
  await cache.removeCachedEmbeddingsByPrefix('memory:');
  assert.equal(await cache.getCachedEmbedding('memory:test', 'stable fact'), null);
  await cache.setCachedEmbeddings([{ key: 'memory:reset', text: 'reset fact', vector: cachedVector }]);
  await cache.clearEmbeddingCache();
  assert.equal(await cache.getCachedEmbedding('memory:reset', 'reset fact'), null,
    'app reset must clear the in-memory embedding cache too');

  const delayedCacheStorage = makeDeferredReadStorage();
  const delayedCache = loadTsModule(
    'src/intelligence/embeddings/embedding-cache.ts',
    {
      '@react-native-async-storage/async-storage': delayedCacheStorage,
      './gemini-embeddings': { GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2' },
    },
  );
  const pendingCacheRead = delayedCache.getCachedEmbedding('memory:old', 'old fact');
  await delayedCache.clearEmbeddingCache();
  delayedCacheStorage.resolveRead(JSON.stringify([{
    key: 'memory:old', textHash: 'deadbeef', model: 'gemini-embedding-2',
    vector: cachedVector, updatedAt: Date.now(),
  }]));
  await pendingCacheRead;
  assert.equal(await delayedCache.getCachedEmbedding('memory:old', 'old fact'), null,
    'a cache read already in flight must not resurrect vectors after reset');

  const secureValues = new Map();
  let secureReads = 0;
  const secureStoreMock = {
    getItemAsync: async (key) => {
      secureReads += 1;
      return secureValues.get(key) ?? null;
    },
    setItemAsync: async (key, value) => { secureValues.set(key, value); },
    deleteItemAsync: async (key) => { secureValues.delete(key); },
  };
  const secureKeyModule = loadTsModule('src/state/api-keys.ts', {
    'expo-secure-store': secureStoreMock,
  });
  await secureKeyModule.saveApiKey('gemini', 'primary-key');
  await secureKeyModule.saveBackupKey('gemini', 2, 'backup-key');
  const beforeKeyRing = secureReads;
  const [ringA, ringB] = await Promise.all([
    secureKeyModule.getKeyRing('gemini'),
    secureKeyModule.getKeyRing('gemini'),
  ]);
  assert.deepEqual(ringA, ringB);
  assert.equal(secureReads - beforeKeyRing, 3,
    'concurrent key-ring reads should share the same three SecureStore reads');
  const cachedKeyReads = secureReads;
  await secureKeyModule.getKeyRing('gemini');
  assert.equal(secureReads, cachedKeyReads, 'a warm key ring should not reread SecureStore');
  await secureKeyModule.saveBackupKey('gemini', 3, 'third-key');
  const beforeKeyRefresh = secureReads;
  const refreshedRing = await secureKeyModule.getKeyRing('gemini');
  assert.equal(secureReads - beforeKeyRefresh, 3,
    'editing a backup key must invalidate the cached key ring');
  assert.equal(refreshedRing.keys[2], 'third-key');

  const docStorage = makeStorage();
  const documentIssues = [];
  const documentObservability = {
    recordIntelligenceIssue: (source, error) => documentIssues.push({ source, error }),
  };
  let failDocumentEmbedding = false;
  let documentQueryEmbeddingCalls = 0;
  const docEmbeddings = {
    GEMINI_EMBEDDING_DIMENSIONS: 768,
    GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2',
    GEMINI_EMBEDDING_FALLBACK_MODEL: 'gemini-embedding-001',
    compressEmbedding: (vector) => vector.map((value) => Math.max(-127, Math.min(127, Math.round(value * 127)))),
    cosineSimilarityCompressed: embeddingModule.cosineSimilarityCompressed,
    embedSearchQuery: async () => {
      documentQueryEmbeddingCalls += 1;
      return makeVector(1);
    },
    embedSearchQueryForModel: async () => {
      documentQueryEmbeddingCalls += 1;
      return makeVector(1);
    },
    embedDocumentChunksWithModel: async (chunks) => {
      if (failDocumentEmbedding) throw new Error('simulated offline state');
      return chunks.map(() => ({ vector: makeVector(1), model: 'gemini-embedding-2', dimensions: 768 }));
    },
    embedDocumentChunks: async (chunks) => chunks.map(() => makeVector(1)),
  };
  const documentStore = loadTsModule(
    'src/intelligence/rag/document-store.ts',
    {
      '@react-native-async-storage/async-storage': docStorage,
      '@/intelligence/embeddings/gemini-embeddings': docEmbeddings,
      '@/intelligence/retrieval/lexical': lexical,
      '@/intelligence/observability': documentObservability,
    },
  );
  const indexedCount = await documentStore.indexDocumentText({
    name: 'Botany notes',
    sourceUri: 'file://botany.txt',
    text: 'Orchid plants produce distinctive flowers in tropical forests.',
  });
  assert.equal(indexedCount, 1);
  assert.equal(await documentStore.isDocumentIndexed('file://botany.txt'), true);
  const semanticResult = await documentStore.searchIndexedDocuments(
    'azure blossoms',
    4,
    docEmbeddings.compressEmbedding(makeVector(1)),
  );
  assert.match(semanticResult, /Orchid plants/);
  failDocumentEmbedding = true;
  await assert.rejects(
    documentStore.indexDocumentText({
      name: 'Replacement',
      sourceUri: 'file://botany.txt',
      text: 'replacement content',
    }),
    /simulated offline state/,
  );
  assert.equal(await documentStore.isDocumentIndexed('file://botany.txt'), true,
    'failed re-indexing must preserve the previous working index');
  assert.ok(documentIssues.some((issue) => issue.source === 'Document chunk embeddings'),
    'a failed document embedding must be visible in the intelligence diagnostics');
  failDocumentEmbedding = false;
  await documentStore.removeIndexedDocument('file://botany.txt');
  assert.equal(await documentStore.isDocumentIndexed('file://botany.txt'), false);
  await documentStore.indexDocumentText({
    name: 'Reset fixture',
    sourceUri: 'file://reset.txt',
    text: 'This content must disappear during a full app reset.',
  });
  await documentStore.clearIndexedDocuments();
  assert.equal(await documentStore.isDocumentIndexed('file://reset.txt'), false,
    'app reset must clear the in-memory document index');
  await documentStore.savePdfExtractionCheckpoint(
    'checkpoint-fixture',
    2,
    [{ locator: 'page 1', text: 'Saved PDF progress.' }],
    [1],
  );
  const savedPdfCheckpoint = await documentStore.loadPdfExtractionCheckpoint('checkpoint-fixture', 2);
  assert.equal(savedPdfCheckpoint.coveredPages.join(','), '1');
  assert.match(savedPdfCheckpoint.sections[0].text, /Saved PDF progress/);
  await documentStore.clearIndexedDocuments();
  assert.equal(
    await documentStore.loadPdfExtractionCheckpoint('checkpoint-fixture', 2),
    null,
    'a full app reset must remove partial PDF extraction checkpoints',
  );


  const sectionCount = await documentStore.indexDocumentSections({
    name: 'Biology slides.pdf',
    sourceUri: 'file://biology.pdf',
    sections: [
      { locator: 'page 1', text: 'Cells store genetic information in DNA.' },
      { locator: 'page 4', text: 'Chlorophyll absorbs red and blue light during photosynthesis.' },
    ],
  });
  assert.equal(sectionCount, 2);
  const storedDocEntry = [...docStorage.values.entries()].find(([key]) =>
    key.startsWith('@music:ai-doc:'),
  );
  assert.ok(storedDocEntry, 'indexed document chunks should be persisted under their document key');
  const storedDocChunks = JSON.parse(storedDocEntry[1]);
  assert.ok(storedDocChunks.every((chunk) => typeof chunk.documentId === 'string'));
  assert.ok(storedDocChunks.every((chunk) => !Object.prototype.hasOwnProperty.call(chunk, 'id')),
    'new document chunks should not persist the unused per-chunk id');

  const pageResult = await documentStore.searchIndexedDocuments('chlorophyll photosynthesis', 4, null);
  assert.match(pageResult, /Biology slides\.pdf · page 4/);
  assert.match(pageResult, /Chlorophyll absorbs/);
  const standalonePageResult = await documentStore.searchIndexedDocuments('chlorophyll photosynthesis');
  assert.match(standalonePageResult, /Chlorophyll absorbs/,
    'standalone document retrieval should embed the query when no vector is supplied');
  assert.equal(documentQueryEmbeddingCalls, 1);

  const overlapText =
    'prefix '.repeat(123) + 'sharedkeyword '.repeat(10) + 'tail '.repeat(80);
  const overlapCount = await documentStore.indexDocumentText({
    name: 'Overlap fixture',
    sourceUri: 'file://overlap.txt',
    text: overlapText,
  });
  assert.ok(overlapCount >= 2, 'overlap fixture must produce adjacent chunks');
  const overlapResult = await documentStore.searchIndexedDocuments('sharedkeyword', 4, null);
  assert.equal(await documentStore.searchIndexedDocuments('sharedkeyword', 0, null), '',
    'a zero result limit must return no document excerpts');
  assert.equal((overlapResult.match(/\[Indexed document:/g) ?? []).length, 1,
    'adjacent chunks that share the same matching overlap should not be returned twice');
  await documentStore.removeIndexedDocument('file://overlap.txt');

  await documentStore.removeIndexedDocument('file://biology.pdf');

  const delayedDocumentStorage = makeDeferredReadStorage();
  const delayedDocumentStore = loadTsModule(
    'src/intelligence/rag/document-store.ts',
    {
      '@react-native-async-storage/async-storage': delayedDocumentStorage,
      '@/intelligence/embeddings/gemini-embeddings': docEmbeddings,
      '@/intelligence/retrieval/lexical': lexical,
      '@/intelligence/observability': observabilityStub,
    },
  );
  const pendingDocumentRead = delayedDocumentStore.loadIndexedDocuments();
  await delayedDocumentStore.clearIndexedDocuments();
  delayedDocumentStorage.resolveRead(JSON.stringify([{
    id: 'old', documentId: 'old', name: 'Old document', sourceUri: 'file://old.txt',
    chunkIndex: 0, totalChunks: 1, createdAt: Date.now(), text: 'Old private text',
  }]));
  await pendingDocumentRead;
  assert.equal(await delayedDocumentStore.isDocumentIndexed('file://old.txt'), false,
    'a document read already in flight must not resurrect the index after reset');

  const capturedPdfIndexCalls = [];
  const pdfKeys = {
    getKeyRing: async () => ({ keys: ['test-key', 'backup-key'], activeSlot: 1 }),
    saveActiveSlot: async () => undefined,
  };
  const pdfModels = {
    GEMINI_MODELS: [
      { id: 'gemini-3.5-flash-lite', apiModel: 'gemini-3.5-flash-lite' },
      { id: 'gemini-3.1-flash-lite', apiModel: 'gemini-3.1-flash-lite' },
    ],
  };
  const pdfDocStore = {
    indexDocumentSections: async (args) => {
      capturedPdfIndexCalls.push(args);
      return args.sections.length;
    },
  };
  const pdfFetchCalls = [];
  const pdfModule = loadTsModule(
    'src/intelligence/rag/pdf-document.ts',
    {
      'pdf-lib': { PDFDocument },
      'crypto-js': CryptoJS,
      '@/state/api-keys': pdfKeys,
      '@/state/model-choice': pdfModels,
      '@/intelligence/rag/document-store': pdfDocStore,
      '@/intelligence/observability': observabilityStub,
    },
    {
      // pdf-lib validates arrays with `instanceof`, so hand it the main realm's constructors.
      Array,
      Uint8Array,
      ArrayBuffer,
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        pdfFetchCalls.push({ url, init, body });
        const prompt = body.contents[0].parts[0].text;
        const range = prompt.match(/original pages (\d+) through (\d+)/);
        const start = Number(range[1]);
        const end = Number(range[2]);
        const lines = [];
        for (let page = start; page <= end; page += 1) {
          lines.push(`--- PAGE ${page} ---`);
          lines.push(page === 2 ? '[No readable text]' : `PDF page ${page} content about orchids and light.`);
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            candidates: [{
              content: { parts: [{ text: lines.join('\n') }] },
              finishReason: 'STOP',
            }],
          }),
        };
      },
    },
  );

  const pdfBytes = await makePdf(8);
  const split = await pdfModule.splitPdfPageBatches(pdfBytes, 6);
  assert.equal(split.pageCount, 8);
  assert.equal(
    JSON.stringify(split.batches.map((batch) => [batch.startPage, batch.endPage])),
    JSON.stringify([[1, 6], [7, 8]]),
  );
  assert.equal((await PDFDocument.load(Buffer.from(split.batches[0].base64, 'base64'))).getPageCount(), 6);
  assert.equal((await PDFDocument.load(Buffer.from(split.batches[1].base64, 'base64'))).getPageCount(), 2);

  const pdfProgress = [];
  const pdfIndexed = await pdfModule.indexPdfDocument({
    name: 'Botany handbook.pdf',
    sourceUri: 'file://botany.pdf',
    bytes: pdfBytes,
    onProgress: (progress) => pdfProgress.push(progress),
  });
  assert.equal(pdfIndexed.pageCount, 8);
  assert.equal(pdfIndexed.chunkCount, 7, 'a page with no readable text is skipped');
  assert.equal(pdfFetchCalls.length, 2);
  assert.match(pdfFetchCalls[0].url, /\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(pdfFetchCalls[0].init.headers['x-goog-api-key'], 'test-key');
  const firstParts = pdfFetchCalls[0].body.contents[0].parts;
  assert.match(firstParts[0].text, /original pages 1 through 6/);
  assert.equal(firstParts[1].inline_data.mime_type, 'application/pdf');
  assert.equal(
    (await PDFDocument.load(Buffer.from(firstParts[1].inline_data.data, 'base64'))).getPageCount(),
    6,
  );
  assert.equal(pdfFetchCalls[0].body.generationConfig.temperature, 0);
  assert.equal(pdfFetchCalls[0].body.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
  assert.equal(capturedPdfIndexCalls.length, 1);
  assert.equal(capturedPdfIndexCalls[0].sourceUri, 'file://botany.pdf');
  assert.equal(capturedPdfIndexCalls[0].sections.length, 7);
  assert.equal(capturedPdfIndexCalls[0].sections[0].locator, 'page 1');
  assert.equal(capturedPdfIndexCalls[0].sections.some((section) => section.locator === 'page 2'), false);
  assert.equal(capturedPdfIndexCalls[0].sections.some((section) => section.locator === 'page 8'), true);
  assert.equal(
    JSON.stringify(pdfProgress.map((item) => item.stage)),
    JSON.stringify(['extract', 'extract', 'embed']),
  );

  const relativeMarkers = pdfModule.parseExtractedPdfPages(
    '--- PAGE 1 ---\nFirst excerpt\n--- PAGE 2 ---\nSecond excerpt',
    7,
    8,
  );
  assert.equal(
    JSON.stringify(relativeMarkers),
    JSON.stringify([
      { locator: 'page 7', text: 'First excerpt' },
      { locator: 'page 8', text: 'Second excerpt' },
    ]),
    'renumbered batch page markers map back to original PDF pages',
  );
  const incompleteMarkers = pdfModule.parseExtractedPdfPagesDetailed(
    ['--- PAGE 1 ---', 'Only the first page is present.'].join('\n'),
    1,
    3,
  );
  assert.equal(JSON.stringify(incompleteMarkers.coveredPages), '[1]');
  assert.equal(JSON.stringify(incompleteMarkers.missingPages), '[2,3]',
    'PDF parsing must expose every missing page marker in a multi-page batch');

  assert.equal(
    JSON.stringify(pdfModule.parseExtractedPdfPages('Plain text without markers', 4, 4)),
    JSON.stringify([{ locator: 'page 4', text: 'Plain text without markers' }]),
  );
  assert.equal(
    JSON.stringify(
      pdfModule.parseExtractedPdfPages(
        '--- PAGE 1 ---\n[No readable text]\n--- PAGE 2 ---\nActual text',
        1,
        2,
      ),
    ),
    JSON.stringify([{ locator: 'page 2', text: 'Actual text' }]),
  );
  const largePdfBatches = await pdfModule.splitPdfPageBatches(await makePdf(101));
  assert.equal(largePdfBatches.pageCount, 101,
    'PDF ingestion must support documents beyond the former 100-page ceiling');
  assert.equal(largePdfBatches.batches.length, 17,
    'large PDFs must be split into bounded six-page requests');
  assert.equal(largePdfBatches.batches[0].startPage, 1);
  assert.equal(largePdfBatches.batches[0].endPage, 6);
  assert.equal(largePdfBatches.batches.at(-1).startPage, 97);
  assert.equal(largePdfBatches.batches.at(-1).endPage, 101);
  assert.ok(largePdfBatches.batches.every((batch) =>
    batch.endPage - batch.startPage + 1 <= pdfModule.PDF_PAGES_PER_REQUEST),
  'no generated PDF batch may exceed the configured per-request page limit');

  const noKeyPdfModule = loadTsModule(
    'src/intelligence/rag/pdf-document.ts',
    {
      'pdf-lib': { PDFDocument },
      'crypto-js': CryptoJS,
      '@/state/api-keys': {
        getKeyRing: async () => ({ keys: [], activeSlot: 1 }),
        saveActiveSlot: async () => undefined,
      },
      '@/state/model-choice': pdfModels,
      '@/intelligence/rag/document-store': pdfDocStore,
      '@/intelligence/observability': observabilityStub,
    },
    { Array, Uint8Array, ArrayBuffer },
  );
  await assert.rejects(
    noKeyPdfModule.indexPdfDocument({
      name: 'Locked.pdf',
      sourceUri: 'file://locked.pdf',
      bytes: await makePdf(1),
    }),
    /Gemini API key/,
  );

  const conversationStorage = makeStorage();
  const conversationCache = {
    getCachedEmbedding: async () => null,
    setCachedEmbeddings: async () => undefined,
  };
  let conversationQueryEmbeddingCalls = 0;
  const conversationEmbeddings = {
    compressEmbedding: docEmbeddings.compressEmbedding,
    cosineSimilarityCompressed: embeddingModule.cosineSimilarityCompressed,
    embedSearchQuery: async () => {
      conversationQueryEmbeddingCalls += 1;
      return makeVector(1);
    },
    embedDocumentChunks: async (chunks) =>
      chunks.map((chunk) => chunk.text.toLowerCase().includes('orchid') ? makeVector(1) : makeVector(0, 1)),
  };
  const conversationRetriever = loadTsModule(
    'src/intelligence/retrieval/conversation-retriever.ts',
    {
      '@/intelligence/embeddings/gemini-embeddings': conversationEmbeddings,
      '@/intelligence/embeddings/embedding-cache': conversationCache,
      '@/intelligence/retrieval/lexical': lexical,
      '@/intelligence/observability': observabilityStub,
    },
  );
  const oldMessages = Array.from({ length: 21 }, (_, index) => ({
    role: index === 0 ? 'user' : 'bot',
    text: index === 0 ? 'Orchid flowers bloom in warm forests.' : 'Unrelated archived message.',
  }));
  const semanticConversation = await conversationRetriever.retrieveConversationExcerpts({
    query: 'azure blossoms',
    sessions: [{ id: 'active', title: 'Garden chat', messages: oldMessages }],
    activeSessionId: 'active',
    activeMessages: oldMessages,
    queryVector: docEmbeddings.compressEmbedding(makeVector(1)),
    limit: 3,
  });
  assert.equal(semanticConversation.length, 1,
    'semantic conversation retrieval must find paraphrases without shared keywords');
  assert.match(semanticConversation[0].text, /Orchid flowers/);
  const fairSessions = ['older-session', 'newer-session'].map((id, index) => ({
    id,
    title: id,
    updatedAt: index === 0 ? 100 : 200,
    messages: Array.from({ length: 50 }, (_, messageIndex) => ({
      role: 'user',
      text: 'Orchid context archived entry ' + messageIndex + ' contains useful notes.',
    })),
  }));
  const fairConversationResults = await conversationRetriever.retrieveConversationExcerpts({
    query: 'azure blossoms',
    sessions: fairSessions,
    activeSessionId: 'current-session',
    activeMessages: [],
    queryVector: docEmbeddings.compressEmbedding(makeVector(1)),
    limit: 20,
  });
  const fairCounts = fairConversationResults.reduce((counts, excerpt) => {
    counts[excerpt.sessionId] = (counts[excerpt.sessionId] ?? 0) + 1;
    return counts;
  }, {});
  assert.equal(fairCounts['older-session'], 10,
    'the recent semantic pool must retain candidates from older saved sessions');
  assert.equal(fairCounts['newer-session'], 10,
    'the newest saved session must not crowd every other session out of retrieval');

  const standaloneConversation = await conversationRetriever.retrieveConversationExcerpts({
    query: 'azure blossoms',
    sessions: [{ id: 'active', title: 'Garden chat', messages: oldMessages }],
    activeSessionId: 'active',
    activeMessages: oldMessages,
    limit: 3,
  });
  assert.equal(standaloneConversation.length, 1,
    'standalone conversation retrieval should embed the query when no vector is supplied');
  assert.equal(conversationQueryEmbeddingCalls, 1);


  const memoryStorage = makeStorage();
  let memoryQueryEmbeddingCalls = 0;
  const memoryRetriever = loadTsModule(
    'src/intelligence/memory/retriever.ts',
    {
      '@/intelligence/embeddings/gemini-embeddings': {
        compressEmbedding: docEmbeddings.compressEmbedding,
        cosineSimilarityCompressed: embeddingModule.cosineSimilarityCompressed,
        embedSearchQuery: async () => {
          memoryQueryEmbeddingCalls += 1;
          return makeVector(1);
        },
        embedDocumentChunks: async (chunks) => chunks.map(() => makeVector(1)),
      },
      '@/intelligence/embeddings/embedding-cache': {
        getCachedEmbedding: async () => null,
        setCachedEmbeddings: async () => undefined,
      },
      '@/intelligence/observability': observabilityStub,
      '@/intelligence/retrieval/lexical': lexical,
    },
  );
  const standaloneMemory = await memoryRetriever.retrieveRelevantMemories(
    [{ id: 'memory-1', text: 'Orchid flowers bloom in warm forests.', createdAt: 1 }],
    'azure blossoms',
  );
  assert.match(standaloneMemory, /Orchid flowers/,
    'standalone memory retrieval should embed the query when no vector is supplied');
  assert.equal(memoryQueryEmbeddingCalls, 1);

  const memoryStore = loadTsModule(
    'src/state/memory.ts',
    {
      '@react-native-async-storage/async-storage': memoryStorage,
      '@/intelligence/embeddings/embedding-cache': {
        removeCachedEmbedding: async () => undefined,
        removeCachedEmbeddingsByPrefix: async () => undefined,
      },
    },
  );
  await memoryStore.loadMemory();
  await memoryStore.setAutoMemoryEnabled(true);
  const revisionBeforeClear = memoryStore.getMemoryRevision();
  await memoryStore.clearMemory();
  const lateMemories = await memoryStore.addAutomaticMemories(
    ['The user prefers concise technical explanations for ongoing projects.'],
    'session-before-clear',
    revisionBeforeClear,
  );
  assert.equal(lateMemories.length, 0,
    'an extraction started before Clear all must not restore deleted memories');
  assert.equal((await memoryStore.loadMemory()).length, 0);

  await memoryStore.addMemory('The user maintains a long-running application project.');
  const revisionBeforeDelete = memoryStore.getMemoryRevision();
  const savedMemory = (await memoryStore.loadMemory())[0];
  await memoryStore.removeMemory(savedMemory.id);
  const lateAfterDelete = await memoryStore.addAutomaticMemories(
    ['The user maintains a long-running application project.'],
    'session-before-delete',
    revisionBeforeDelete,
  );
  assert.equal(lateAfterDelete.length, 0,
    'deleting a note must invalidate any older in-flight extraction');

  const malformedChatStorage = makeStorage();
  await malformedChatStorage.setItem('@music:chat-sessions-v1', JSON.stringify([{
    id: 'recoverable-session',
    title: 'Recoverable session',
    updatedAt: 42,
    messages: [
      { role: 'user', text: 'Valid first message.' },
      { role: 'invalid-role', text: 'This malformed message should be dropped.' },
      {
        role: 'bot',
        text: 'Valid reply with malformed optional metadata.',
        tools: [{ name: 'bad tool trace' }],
        sources: [{ title: 'Missing URL' }],
      },
    ],
  }]));
  const malformedChatStore = loadTsModule(
    'src/state/chat-sessions.ts',
    {
      '@react-native-async-storage/async-storage': malformedChatStorage,
      '@/intelligence/embeddings/embedding-cache': {
        removeCachedEmbeddingsByPrefix: async () => undefined,
      },
      '@/state/diagnostics': { recordDiagnostic: async () => undefined },
    },
  );
  const recoveredSessions = await malformedChatStore.loadChatSessions();
  assert.equal(recoveredSessions.length, 1,
    'one malformed message must not discard its otherwise valid conversation');
  assert.equal(recoveredSessions[0].messages.length, 2,
    'invalid messages should be dropped while valid messages remain');
  assert.equal(recoveredSessions[0].messages[1].text, 'Valid reply with malformed optional metadata.');
  assert.equal(recoveredSessions[0].messages[1].tools, undefined);
  assert.equal(recoveredSessions[0].messages[1].sources, undefined);

  const chatStorage = makeStorage();
  const evictedEmbeddingPrefixes = [];
  const chatStore = loadTsModule(
    'src/state/chat-sessions.ts',
    {
      '@react-native-async-storage/async-storage': chatStorage,
      '@/intelligence/embeddings/embedding-cache': {
        removeCachedEmbeddingsByPrefix: async (prefix) => {
          evictedEmbeddingPrefixes.push(prefix);
        },
      },
      '@/state/diagnostics': { recordDiagnostic: async () => undefined },
    },
  );
  for (let index = 0; index < 30; index += 1) {
    await chatStore.saveChatSession({
      id: `session-${index}`,
      title: `Session ${index}`,
      messages: [{ role: 'user', text: `Message ${index}` }],
      updatedAt: index,
    });
  }
  await chatStore.saveChatSession({
    id: 'session-new',
    title: 'Newest session',
    messages: [{ role: 'user', text: 'Newest message' }],
    updatedAt: 31,
  });
  const retainedSessions = await chatStore.loadChatSessions();
  assert.equal(retainedSessions.length, 30);
  assert.equal(retainedSessions.some((session) => session.id === 'session-0'), false);
  assert.ok(evictedEmbeddingPrefixes.includes('conversation-message:session-0:'));
  assert.ok(evictedEmbeddingPrefixes.includes('conversation-summary:session-0'));

  // Failed chat writes must not replace the last durable in-memory snapshot.
  const originalChatSetItem = chatStorage.setItem.bind(chatStorage);
  let failChatWrites = false;
  chatStorage.setItem = async (key, value) => {
    if (failChatWrites) throw new Error('simulated storage full');
    return originalChatSetItem(key, value);
  };
  failChatWrites = true;
  let saveReported = false;
  const failedSaveResult = await chatStore.saveChatSession({
    id: 'session-new', title: 'Unsaved title',
    messages: [{ role: 'user', text: 'Unsaved update' }], updatedAt: 99,
  }, () => { saveReported = true; });
  assert.equal(saveReported, true, 'failed chat saves must notify the caller');
  assert.equal(failedSaveResult.find((item) => item.id === 'session-new').title, 'Newest session');
  assert.equal((await chatStore.loadChatSessions()).find((item) => item.id === 'session-new').title, 'Newest session',
    'failed chat saves must preserve the last durable cache');
  let pinReported = false;
  await chatStore.setChatSessionPinned('session-new', true, () => { pinReported = true; });
  assert.equal(pinReported, true, 'failed pin writes must notify the caller');
  assert.equal((await chatStore.loadChatSessions()).find((item) => item.id === 'session-new').pinned, undefined);
  let deleteReported = false;
  await chatStore.deleteChatSession('session-new', () => { deleteReported = true; });
  assert.equal(deleteReported, true, 'failed delete writes must notify the caller');
  assert.ok((await chatStore.loadChatSessions()).some((item) => item.id === 'session-new'),
    'failed delete must not remove the session from the durable cache');
  failChatWrites = false;

  let summaryRequestOptions = null;
  let summaryPrompt = '';
  const summaryGenerator = loadTsModule(
    'src/intelligence/compression/summary-generator.ts',
    {
      '@/api/chat-ai': {
        requestChatReply: async (turns, keys, attachments, options) => {
          summaryPrompt = turns[0].content;
          summaryRequestOptions = options;
          return { text: '## Topics and goals\\nThe user is planning an app.\\n## Pending work\\nTest retrieval.' };
        },
      },
      './context-budget': budget,
    },
  );
  const generatedSummary = await summaryGenerator.generateConversationSummary({
    messages: [{ role: 'user', text: 'I am planning an app and need to test retrieval.' }],
    startIndex: 0,
    keys: {},
    model: 'auto',
  });
  assert.match(generatedSummary, /planning an app/);
  assert.match(summaryPrompt, /message 1 · USER/);
  assert.equal(summaryRequestOptions.disableTools, true);
  assert.equal(summaryRequestOptions.maxOutputTokens, 1200);

  // Concurrent indexing must merge against the latest durable index after embeddings finish.
  const raceStorage = makeStorage();
  const pendingDocumentEmbeddings = [];
  const raceEmbeddings = {
    ...docEmbeddings,
    embedDocumentChunksWithModel: async (chunks) => new Promise((resolve) => {
      pendingDocumentEmbeddings.push(() => resolve(chunks.map(() => ({
        vector: makeVector(1),
        model: 'gemini-embedding-2',
        dimensions: 768,
      }))));
    }),
  };
  const raceDocumentStore = loadTsModule(
    'src/intelligence/rag/document-store.ts',
    {
      '@react-native-async-storage/async-storage': raceStorage,
      '@/intelligence/embeddings/gemini-embeddings': raceEmbeddings,
      '@/intelligence/retrieval/lexical': lexical,
      '@/intelligence/observability': observabilityStub,
    },
  );
  const firstConcurrentIndex = raceDocumentStore.indexDocumentText({
    name: 'First concurrent note',
    sourceUri: 'file://concurrent-first.txt',
    text: 'First concurrent document content.',
  });
  const secondConcurrentIndex = raceDocumentStore.indexDocumentText({
    name: 'Second concurrent note',
    sourceUri: 'file://concurrent-second.txt',
    text: 'Second concurrent document content.',
  });
  for (let attempt = 0; attempt < 20 && pendingDocumentEmbeddings.length < 2; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(pendingDocumentEmbeddings.length, 2,
    'both document embeddings should be in flight at the same time');
  pendingDocumentEmbeddings[1]();
  await secondConcurrentIndex;
  pendingDocumentEmbeddings[0]();
  await firstConcurrentIndex;
  assert.equal(await raceDocumentStore.isDocumentIndexed('file://concurrent-first.txt'), true);
  assert.equal(await raceDocumentStore.isDocumentIndexed('file://concurrent-second.txt'), true,
    'an earlier embedding result must merge with the newer persisted document, not overwrite it');

  // Deterministic semantic-ranking fixture: one synthetic query vector should rank its matching source first.
  const evalStorage = makeStorage();
  const evalEmbeddings = {
    GEMINI_EMBEDDING_DIMENSIONS: 768,
    GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2',
    compressEmbedding: (vector) => vector.map((value) => Math.round(value * 127)),
    cosineSimilarityCompressed: embeddingModule.cosineSimilarityCompressed,
    embedSearchQuery: async () => makeVector(0, 1),
    embedDocumentChunksWithModel: async (chunks) =>
      chunks.map((chunk) => {
        const vector = chunk.text.toLowerCase().includes('deep sea')
          ? makeVector(0, 1)
          : makeVector(1, 0);
        return { vector, model: 'gemini-embedding-2', dimensions: 768 };
      }),
  };
  const evaluationStore = loadTsModule(
    'src/intelligence/rag/document-store.ts',
    {
      '@react-native-async-storage/async-storage': evalStorage,
      '@/intelligence/embeddings/gemini-embeddings': evalEmbeddings,
      '@/intelligence/retrieval/lexical': lexical,
      '@/intelligence/observability': observabilityStub,
    },
  );
  await evaluationStore.indexDocumentText({
    name: 'Botany.pdf',
    sourceUri: 'file://evaluation-botany.pdf',
    text: 'Orchid petals and pollination in tropical forests.',
  });
  await evaluationStore.indexDocumentText({
    name: 'Deep Sea.pdf',
    sourceUri: 'file://evaluation-ocean.pdf',
    text: 'Deep sea circulation moves nutrients through the ocean.',
  });
  await evaluationStore.indexDocumentText({
    name: 'Geology.pdf',
    sourceUri: 'file://evaluation-geology.pdf',
    text: 'Granite formations cool slowly beneath mountain ranges.',
  });
  const evaluationResult = await evaluationStore.searchIndexedDocuments(
    'pelagic circulation patterns',
    3,
  );
  const rankedDocumentNames = [
    ...evaluationResult.matchAll(/^\[Indexed document: ([^\]]+)\]/gm),
  ].map((match) => (match[1] ?? '').split(' · ')[0]);
  const expectedRank = rankedDocumentNames.indexOf('Deep Sea.pdf');
  const reciprocalRank = expectedRank >= 0 ? 1 / (expectedRank + 1) : 0;
  assert.equal(reciprocalRank, 1,
    'the deterministic semantic fixture should place its relevant source at rank 1 (MRR@1 = 1)');

  // Document store: unlimited app-side section cap, per-document storage and management API.
  const evictionStorage = makeStorage();
  const evictionStore = loadTsModule(
    'src/intelligence/rag/document-store.ts',
    {
      '@react-native-async-storage/async-storage': evictionStorage,
      '@/intelligence/embeddings/gemini-embeddings': docEmbeddings,
      '@/intelligence/retrieval/lexical': lexical,
      '@/intelligence/observability': observabilityStub,
    },
  );
  const manySections = (label, count) =>
    Array.from({ length: count }, (_, index) => ({
      locator: `page ${index + 1}`,
      text: `${label} section ${index + 1} uniquecontent`,
    }));
  await evictionStore.indexDocumentSections({
    name: 'Old.pdf',
    sourceUri: 'file://old.pdf',
    sections: manySections('olddoc', 300),
  });
  const documentNotices = [];
  await evictionStore.indexDocumentSections({
    name: 'New.pdf',
    sourceUri: 'file://new.pdf',
    sections: manySections('newdoc', 300),
    onNotice: (message) => documentNotices.push(message),
  });
  assert.equal(await evictionStore.isDocumentIndexed('file://old.pdf'), true,
    'older documents must remain indexed when no app-side section cap is configured');
  assert.equal(await evictionStore.isDocumentIndexed('file://new.pdf'), true);
  const listedDocuments = await evictionStore.listIndexedDocuments();
  assert.equal(listedDocuments.length, 2);
  assert.equal(listedDocuments.find((document) => document.name === 'Old.pdf')?.chunkCount, 300);
  assert.equal(listedDocuments.find((document) => document.name === 'New.pdf')?.chunkCount, 300);
  assert.ok(
    [...evictionStorage.values.keys()].some((key) => key.startsWith('@music:ai-doc:')),
    'documents must be persisted per document instead of one giant array',
  );
  assert.equal(documentNotices.some((message) => /Removed .* older indexed document/.test(message)), false,
    'indexing without a configured section cap must not evict older documents');
  await evictionStore.removeIndexedDocument('file://new.pdf');
  assert.equal((await evictionStore.listIndexedDocuments()).length, 1);
  assert.equal(await evictionStore.isDocumentIndexed('file://old.pdf'), true);

  // PDF ingestion: key fallback on network error, missing-page retry, MAX_TOKENS split, cancel.
  const retryCalls = [];
  const retryPdfModule = loadTsModule(
    'src/intelligence/rag/pdf-document.ts',
    {
      'pdf-lib': { PDFDocument },
      'crypto-js': CryptoJS,
      '@/state/api-keys': pdfKeys,
      '@/state/model-choice': pdfModels,
      '@/intelligence/rag/document-store': pdfDocStore,
      '@/intelligence/observability': observabilityStub,
    },
    {
      Array, Uint8Array, ArrayBuffer,
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        const key = init.headers['x-goog-api-key'];
        const prompt = body.contents[0].parts[0].text;
        const range = prompt.match(/original pages (\d+) through (\d+)/);
        const start = Number(range[1]);
        const end = Number(range[2]);
        retryCalls.push({ key, start, end });
        if (key === 'test-key' && start === 1 && end === 6) throw new Error('network blip');
        let pages = [];
        for (let page = start; page <= end; page += 1) pages.push(page);
        if (start === 7 && end === 8) pages = [7]; // simulate a skipped final page
        const lines = pages.flatMap((page) => [`--- PAGE ${page} ---`, `Retry page ${page} text.`]);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            candidates: [{ content: { parts: [{ text: lines.join('\n') }] }, finishReason: 'STOP' }],
          }),
        };
      },
    },
  );
  const retriedPdf = await retryPdfModule.indexPdfDocument({
    name: 'Retry.pdf',
    sourceUri: 'file://retry.pdf',
    bytes: await makePdf(8),
  });
  assert.equal(retriedPdf.chunkCount, 8, 'retried and split pages must all be indexed');
  assert.ok(retryCalls.some((call) => call.key === 'backup-key'),
    'a network failure must fall back to the backup key');
  assert.ok(retryCalls.some((call) => call.start === 8 && call.end === 8),
    'a skipped page must be retried individually');

  const splitPdfCalls = [];
  const splitPdfModule = loadTsModule(
    'src/intelligence/rag/pdf-document.ts',
    {
      'pdf-lib': { PDFDocument },
      'crypto-js': CryptoJS,
      '@/state/api-keys': pdfKeys,
      '@/state/model-choice': pdfModels,
      '@/intelligence/rag/document-store': pdfDocStore,
      '@/intelligence/observability': observabilityStub,
    },
    {
      Array, Uint8Array, ArrayBuffer,
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        const prompt = body.contents[0].parts[0].text;
        const range = prompt.match(/original pages (\d+) through (\d+)/);
        const start = Number(range[1]);
        const end = Number(range[2]);
        splitPdfCalls.push([start, end]);
        if (end - start + 1 > 2) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'partial' }] }, finishReason: 'MAX_TOKENS' }],
            }),
          };
        }
        const lines = [];
        for (let page = start; page <= end; page += 1) {
          lines.push(`--- PAGE ${page} ---`, `Split page ${page} text.`);
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            candidates: [{ content: { parts: [{ text: lines.join('\n') }] }, finishReason: 'STOP' }],
          }),
        };
      },
    },
  );
  const splitPdf = await splitPdfModule.indexPdfDocument({
    name: 'Split.pdf',
    sourceUri: 'file://split.pdf',
    bytes: await makePdf(4),
  });
  assert.equal(splitPdf.chunkCount, 4);
  assert.ok(splitPdfCalls.some(([start, end]) => start === 1 && end === 2),
    'MAX_TOKENS must split the batch into smaller page ranges');

  const resilientPdfCalls = [];
  const resilientPdfModule = loadTsModule(
    'src/intelligence/rag/pdf-document.ts',
    {
      'pdf-lib': { PDFDocument },
      'crypto-js': CryptoJS,
      '@/state/api-keys': pdfKeys,
      '@/state/model-choice': pdfModels,
      '@/intelligence/rag/document-store': pdfDocStore,
      '@/intelligence/observability': observabilityStub,
    },
    {
      Array, Uint8Array, ArrayBuffer,
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        const prompt = body.contents[0].parts[0].text;
        const range = prompt.match(/original pages (\d+) through (\d+)/);
        const start = Number(range[1]);
        const end = Number(range[2]);
        resilientPdfCalls.push([start, end]);
        if (end > start) throw new Error('simulated multi-page provider failure');
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            candidates: [{
              content: { parts: [{ text: `--- PAGE ${start} ---\\nRecovered page ${start} text.` }] },
              finishReason: 'STOP',
            }],
          }),
        };
      },
    },
  );
  const resilientPdf = await resilientPdfModule.indexPdfDocument({
    name: 'Resilient.pdf',
    sourceUri: 'file://resilient.pdf',
    bytes: await makePdf(3),
  });
  assert.equal(resilientPdf.chunkCount, 3,
    'failed multi-page PDF batches must retry as smaller page ranges');
  assert.ok(resilientPdfCalls.some(([start, end]) => start === 1 && end === 1));
  assert.ok(resilientPdfCalls.some(([start, end]) => start === 2 && end === 2));
  assert.ok(resilientPdfCalls.some(([start, end]) => start === 3 && end === 3));

  // A failed late PDF page leaves durable progress and the next attempt skips completed pages.
  const resumeCalls = [];
  const resumeIndexed = [];
  const resumeState = new Map();
  let failPageFour = true;
  const resumeStore = {
    loadPdfExtractionCheckpoint: async (fingerprint, pageCount) => {
      const saved = resumeState.get(fingerprint);
      return saved && saved.pageCount === pageCount
        ? { sections: [...saved.sections], coveredPages: [...saved.coveredPages] }
        : null;
    },
    savePdfExtractionCheckpoint: async (fingerprint, pageCount, sections, coveredPages) => {
      const saved = resumeState.get(fingerprint);
      const byPage = new Map((saved?.sections ?? []).map((item) => [item.locator, item]));
      for (const section of sections) byPage.set(section.locator, section);
      const pages = new Set(saved?.coveredPages ?? []);
      coveredPages.forEach((page) => pages.add(page));
      resumeState.set(fingerprint, { pageCount, sections: [...byPage.values()], coveredPages: [...pages] });
    },
    clearPdfExtractionCheckpoint: async (fingerprint) => { resumeState.delete(fingerprint); },
    indexDocumentSections: async (args) => {
      resumeIndexed.push(args);
      return args.sections.length;
    },
  };
  const resumeModule = loadTsModule(
    'src/intelligence/rag/pdf-document.ts',
    {
      'pdf-lib': { PDFDocument },
      'crypto-js': CryptoJS,
      '@/state/api-keys': pdfKeys,
      '@/state/model-choice': pdfModels,
      '@/intelligence/rag/document-store': resumeStore,
      '@/intelligence/observability': observabilityStub,
    },
    {
      Array, Uint8Array, ArrayBuffer,
      fetch: async (url, init) => {
        const prompt = JSON.parse(init.body).contents[0].parts[0].text;
        const range = prompt.match(/original pages (\d+) through (\d+)/);
        const start = Number(range[1]);
        const end = Number(range[2]);
        resumeCalls.push([start, end]);
        if (start === 1 && end === 6) {
          const firstPages = [1, 2, 3]
            .map((page) => '--- PAGE ' + page + ' ---\nSaved page ' + page + ' content.')
            .join('\n');
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              candidates: [{ content: { parts: [{ text: firstPages }] }, finishReason: 'STOP' }],
            }),
          };
        }
        if (start === 4 && end === 4 && failPageFour) {
          failPageFour = false;
          return {
            ok: false,
            status: 400,
            text: async () => JSON.stringify({ error: { message: 'simulated page four failure' } }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            candidates: [{
              content: { parts: [{ text: '--- PAGE ' + start + ' ---\nSaved page ' + start + ' content.' }] },
              finishReason: 'STOP',
            }],
          }),
        };
      },
    },
  );
  const resumeBytes = await makePdf(6);
  await assert.rejects(
    resumeModule.indexPdfDocument({
      name: 'Resume.pdf',
      sourceUri: 'file://resume.pdf',
      bytes: resumeBytes,
    }),
    /simulated page four failure/,
  );
  const progressBeforeRetry = [...resumeState.values()][0];
  assert.equal(
    Array.from(progressBeforeRetry.coveredPages).sort((a, b) => a - b).join(','),
    '1,2,3',
    'completed PDF pages should be checkpointed before a later page fails',
  );
  const callsBeforeRetry = resumeCalls.length;
  const resumed = await resumeModule.indexPdfDocument({
    name: 'Resume.pdf',
    sourceUri: 'file://resume.pdf',
    bytes: resumeBytes,
  });
  assert.equal(resumed.pageCount, 6);
  assert.equal(resumeIndexed.length, 1);
  assert.deepEqual(
    Array.from(resumeIndexed[0].sections, (section) => section.locator),
    ['page 1', 'page 2', 'page 3', 'page 4', 'page 5', 'page 6'],
  );
  assert.equal(
    resumeCalls.slice(callsBeforeRetry).some(([start]) => start <= 3),
    false,
    'resume must not re-request pages already present in the checkpoint',
  );
  assert.equal(resumeState.size, 0,
    'successful indexing must clear the PDF extraction checkpoint');

  const cancelPdfController = new AbortController();
  cancelPdfController.abort();
  await assert.rejects(
    pdfModule.indexPdfDocument({
      name: 'Cancel.pdf',
      sourceUri: 'file://cancel.pdf',
      bytes: await makePdf(1),
      signal: cancelPdfController.signal,
    }),
    /cancelled/i,
  );

  // Memory store: a failed read must block writes until the data can be read.
  let memoryReadFails = true;
  let memoryWrites = 0;
  const guardedMemoryStorage = {
    async multiGet(keys) {
      if (memoryReadFails) throw new Error('disk read failed');
      return keys.map((key) => [
        key,
        key === '@music/memory-v1'
          ? JSON.stringify([{ id: 'keep', text: 'Existing saved note.', createdAt: 1, source: 'manual' }])
          : null,
      ]);
    },
    async setItem() { memoryWrites += 1; },
    async multiRemove() {},
  };
  const guardedMemory = loadTsModule(
    'src/state/memory.ts',
    {
      '@react-native-async-storage/async-storage': guardedMemoryStorage,
      '@/intelligence/embeddings/embedding-cache': {
        removeCachedEmbedding: async () => undefined,
        removeCachedEmbeddingsByPrefix: async () => undefined,
      },
    },
  );
  await guardedMemory.loadMemory();
  assert.equal(guardedMemory.isMemoryLoadFailed(), true);
  await assert.rejects(guardedMemory.addMemory('New note'), /could not be read/);
  await guardedMemory.addAutomaticMemories(['Auto note'], 'session');
  assert.equal(memoryWrites, 0, 'no write may run while the stored memories could not be read');
  memoryReadFails = false;
  const recoveredMemory = await guardedMemory.loadMemory();
  assert.equal(recoveredMemory.length, 1);
  assert.equal(recoveredMemory[0].text, 'Existing saved note.');

  // Chat store: one malformed field must not delete a whole conversation.
  const corruptChatStorage = makeStorage();
  await corruptChatStorage.setItem('@music:chat-sessions-v1', JSON.stringify([
    {
      id: 'keep-session',
      title: 'Keep me',
      updatedAt: 5,
      pinned: 'yes',
      summary: { broken: true },
      messages: [
        { role: 'user', text: 'Hello' },
        { role: 'bot', text: 'Bad sources', sources: [{ title: 'missing url' }] },
        {
          role: 'bot',
          text: 'Good reply',
          sources: [{ title: 'Page', url: 'https://example.com' }],
          tools: [{ name: 'n', label: 'l', ok: 'yes' }],
        },
      ],
    },
  ]));
  const corruptChatStore = loadTsModule(
    'src/state/chat-sessions.ts',
    {
      '@react-native-async-storage/async-storage': corruptChatStorage,
      '@/intelligence/embeddings/embedding-cache': { removeCachedEmbeddingsByPrefix: async () => undefined },
      '@/state/diagnostics': { recordDiagnostic: async () => undefined },
    },
  );
  const loadedCorruptSessions = await corruptChatStore.loadChatSessions();
  assert.equal(loadedCorruptSessions.length, 1, 'a malformed field must not drop the conversation');
  assert.equal(loadedCorruptSessions[0].id, 'keep-session');
  assert.equal(loadedCorruptSessions[0].messages.length, 3);
  assert.equal(loadedCorruptSessions[0].messages[1].sources, undefined);
  assert.equal(loadedCorruptSessions[0].summary, undefined);
  assert.equal(loadedCorruptSessions[0].pinned, undefined);

  // Embedding cache: debounced flush and text-prefix verification.
  await cache.setCachedEmbeddings([
    { key: 'memory:prefix', text: 'prefix check fact', vector: cachedVector },
  ]);
  await cache.flushEmbeddingCacheWrites();
  const storedCache = JSON.parse(await asyncStorage.getItem('@music:ai-embedding-cache-v2'));
  const prefixEntry = storedCache.find((entry) => entry.key === 'memory:prefix');
  assert.ok(prefixEntry && prefixEntry.textPrefix === 'prefix check fact');
  const reloadedCache = loadTsModule(
    'src/intelligence/embeddings/embedding-cache.ts',
    {
      '@react-native-async-storage/async-storage': asyncStorage,
      './gemini-embeddings': { GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2' },
    },
  );
  assert.equal((await reloadedCache.getCachedEmbedding('memory:prefix', 'prefix check fact')).length, 768);
  assert.equal(await reloadedCache.getCachedEmbedding('memory:prefix', 'changed prefix fact'), null);

  console.log('AI intelligence regression tests passed: compression, context limits, Gemini embedding contract, vector cache, document RAG, PDF ingestion and retries, semantic conversation retrieval, memory safety, chat sanitization, and summary generation.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
