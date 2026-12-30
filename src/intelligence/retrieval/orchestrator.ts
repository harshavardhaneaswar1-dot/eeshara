import type { MemoryNote } from '@/state/memory';
import type { ChatSession, ChatSessionMessage } from '@/state/chat-sessions';
import { compressEmbedding, embedSearchQuery } from '@/intelligence/embeddings/gemini-embeddings';
import { retrieveRelevantMemories } from '@/intelligence/memory/retriever';
import { formatConversationExcerpts, retrieveConversationExcerpts, type RetrievedConversationExcerpt } from '@/intelligence/retrieval/conversation-retriever';
import { searchIndexedDocuments } from '@/intelligence/rag/document-store';
import { recordIntelligenceIssue } from '@/intelligence/observability';
import { buildLightweightKnowledgeGraph, expandQueryFromGraph } from '@/intelligence/retrieval/knowledge-graph';
import { verifyRetrievalEvidence, type RetrievalEvidence, type EvidenceAssessment } from '@/intelligence/retrieval/evidence-verifier';

export type RetrievalOrchestrationResult = {
  memoryContext: string;
  conversationExcerpts: RetrievedConversationExcerpt[];
  documentContext: string;
  evidence: RetrievalEvidence[];
  assessment: EvidenceAssessment;
  secondPassUsed: boolean;
  expandedQuery: string | null;
};

export async function orchestrateRetrieval(args: {
  query: string;
  memoryNotes: MemoryNote[];
  sessions: ChatSession[];
  activeSessionId: string;
  activeMessages: ChatSessionMessage[];
  activeMessageOffset?: number;
  hasDocumentSources?: boolean;
  signal?: AbortSignal;
}): Promise<RetrievalOrchestrationResult> {
  const empty: RetrievalOrchestrationResult = {
    memoryContext: '', conversationExcerpts: [], documentContext: '', evidence: [],
    assessment: { status: 'insufficient', confidence: 0, evidenceCount: 0, supportedCount: 0 },
    secondPassUsed: false, expandedQuery: null,
  };
  const query = args.query.trim().replace(/\s+/g, ' ').slice(0, 1_000);
  if (!query || args.signal?.aborted) return empty;
  const hasSources = args.hasDocumentSources || args.activeMessages.length > 20 || args.memoryNotes.length > 0 ||
    args.sessions.some(session => session.id !== args.activeSessionId &&
      (session.messages.length > 0 || Boolean(session.summary?.text)));
  let queryVector: number[] | null = null;
  if (hasSources) {
    try { queryVector = compressEmbedding(await embedSearchQuery(query, args.signal)); }
    catch (error) { if (!args.signal?.aborted) recordIntelligenceIssue('Orchestrated query embedding', error); }
  }
  const first = await Promise.all([
    retrieveRelevantMemories(args.memoryNotes, query, 5, queryVector, args.signal)
      .catch(error => { recordIntelligenceIssue('Orchestrated memory retrieval', error); return ''; }),
    retrieveConversationExcerpts({
      query, sessions: args.sessions, activeSessionId: args.activeSessionId,
      activeMessages: args.activeMessages, activeMessageOffset: args.activeMessageOffset,
      limit: 4, queryVector, signal: args.signal,
    }).catch(error => { recordIntelligenceIssue('Orchestrated conversation retrieval', error); return []; }),
    searchIndexedDocuments(query, 4, queryVector, args.signal)
      .catch(error => { recordIntelligenceIssue('Orchestrated document retrieval', error); return ''; }),
  ] as const);
  let [memoryContext, conversationExcerpts, documentContext] = first;
  const buildEvidence = (): RetrievalEvidence[] => {
    const result: RetrievalEvidence[] = [];
    memoryContext.split('\n').filter(line => line.startsWith('- ')).forEach((line, index) =>
      result.push({ id: 'memory:' + index, kind: 'memory', title: 'Saved memory', text: line.slice(2), score: 0 }));
    conversationExcerpts.forEach(item => result.push({
      id: 'conversation:' + item.sessionId + ':' + item.messageIndex,
      kind: 'conversation', title: item.title, text: item.text, score: item.score,
    }));
    for (const match of documentContext.matchAll(/\[Indexed document: ([^\]]+)\]\n([\s\S]*?)(?=\n\n\[Indexed document:|$)/g)) {
      result.push({ id: 'document:' + match[1], kind: 'document', title: match[1], text: match[2], score: 0 });
    }
    return result;
  };
  let evidence = buildEvidence();
  let assessment = verifyRetrievalEvidence(query, evidence);
  let secondPassUsed = false;
  let expandedQuery: string | null = null;
  // At most one graph-guided retry, and only when first-pass evidence is weak.
  if (assessment.status !== 'supported' && !args.signal?.aborted && evidence.length > 0) {
    const graph = buildLightweightKnowledgeGraph(evidence.map(item => item.text));
    const candidate = expandQueryFromGraph(query, graph, 4).slice(0, 1_200);
    if (candidate !== query && candidate.length > query.length) {
      secondPassUsed = true;
      expandedQuery = candidate;
      let expandedVector: number[] | null = null;
      try { expandedVector = compressEmbedding(await embedSearchQuery(candidate, args.signal)); }
      catch (error) { if (!args.signal?.aborted) recordIntelligenceIssue('Agentic retrieval expansion embedding', error); }
      const retry = await Promise.all([
        retrieveRelevantMemories(args.memoryNotes, candidate, 3, expandedVector, args.signal).catch(error => { recordIntelligenceIssue('Agentic memory retrieval', error); return ''; }),
        retrieveConversationExcerpts({
          query: candidate, sessions: args.sessions, activeSessionId: args.activeSessionId,
          activeMessages: args.activeMessages, activeMessageOffset: args.activeMessageOffset,
          limit: 2, queryVector: expandedVector, signal: args.signal,
        }).catch(error => { recordIntelligenceIssue('Agentic conversation retrieval', error); return []; }),
        searchIndexedDocuments(candidate, 2, expandedVector, args.signal).catch(error => { recordIntelligenceIssue('Agentic document retrieval', error); return ''; }),
      ] as const);
      const [extraMemory, extraConversations, extraDocuments] = retry;
      if (extraMemory && !memoryContext.includes(extraMemory)) memoryContext = [memoryContext, extraMemory].filter(Boolean).join('\n');
      const conversationKeys = new Set(conversationExcerpts.map(item => item.sessionId + ':' + item.messageIndex + ':' + item.sourceKind));
      conversationExcerpts = [
        ...conversationExcerpts,
        ...extraConversations.filter(item => !conversationKeys.has(item.sessionId + ':' + item.messageIndex + ':' + item.sourceKind)),
      ].slice(0, 5);
      if (extraDocuments) documentContext = [documentContext, extraDocuments].filter(Boolean).join('\n\n');
      evidence = buildEvidence();
      assessment = verifyRetrievalEvidence(query, evidence);
    }
  }
  return { memoryContext, conversationExcerpts, documentContext, evidence, assessment, secondPassUsed, expandedQuery };
}

export { formatConversationExcerpts };
