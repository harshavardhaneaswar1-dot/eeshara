const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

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
  assert.equal(fallback.length, 20, 'fallback must preserve the latest 20 messages');
  assert.equal(fallback[0], fallbackInput[5], 'fallback must preserve original message objects');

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
  assert.ok(optimized.summary.length <= 650 * 4);
  assert.ok(optimized.memory.length <= 200 * 4);
  assert.ok(optimized.retrieved.length <= 350 * 4);
  assert.ok(optimized.documents.length <= 350 * 4);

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

  const docStorage = makeStorage();
  let failDocumentEmbedding = false;
  const docEmbeddings = {
    GEMINI_EMBEDDING_DIMENSIONS: 768,
    GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2',
    compressEmbedding: (vector) => vector.map((value) => Math.max(-127, Math.min(127, Math.round(value * 127)))),
    cosineSimilarityCompressed: embeddingModule.cosineSimilarityCompressed,
    embedSearchQuery: async () => makeVector(1),
    embedDocumentChunks: async (chunks) => {
      if (failDocumentEmbedding) throw new Error('simulated offline state');
      return chunks.map(() => makeVector(1));
    },
  };
  const documentStore = loadTsModule(
    'src/intelligence/rag/document-store.ts',
    {
      '@react-native-async-storage/async-storage': docStorage,
      '@/intelligence/embeddings/gemini-embeddings': docEmbeddings,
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

  const delayedDocumentStorage = makeDeferredReadStorage();
  const delayedDocumentStore = loadTsModule(
    'src/intelligence/rag/document-store.ts',
    {
      '@react-native-async-storage/async-storage': delayedDocumentStorage,
      '@/intelligence/embeddings/gemini-embeddings': docEmbeddings,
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

  const conversationStorage = makeStorage();
  const conversationCache = {
    getCachedEmbedding: async () => null,
    setCachedEmbeddings: async () => undefined,
  };
  const conversationEmbeddings = {
    compressEmbedding: docEmbeddings.compressEmbedding,
    cosineSimilarityCompressed: embeddingModule.cosineSimilarityCompressed,
    embedSearchQuery: async () => makeVector(1),
    embedDocumentChunks: async (chunks) =>
      chunks.map((chunk) => chunk.text.toLowerCase().includes('orchid') ? makeVector(1) : makeVector(0, 1)),
  };
  const conversationRetriever = loadTsModule(
    'src/intelligence/retrieval/conversation-retriever.ts',
    {
      '@/intelligence/embeddings/gemini-embeddings': conversationEmbeddings,
      '@/intelligence/embeddings/embedding-cache': conversationCache,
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

  const memoryStorage = makeStorage();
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
  assert.equal(summaryRequestOptions.maxOutputTokens, 700);

  console.log('AI intelligence regression tests passed: compression, context limits, Gemini embedding contract, vector cache, document RAG, semantic conversation retrieval, memory-clear safety, and summary generation.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
