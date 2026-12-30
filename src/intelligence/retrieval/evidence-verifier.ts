import { buildLexicalQuery, lexicalScore } from '@/intelligence/retrieval/lexical';

export type EvidenceKind = 'document' | 'conversation' | 'memory';
export type RetrievalEvidence = { id: string; kind: EvidenceKind; title: string; text: string; score: number };
export type EvidenceAssessment = { status: 'supported' | 'partial' | 'insufficient'; confidence: number; evidenceCount: number; supportedCount: number };

/** Measures query-related retrieval support; it does not certify factual truth. */
export function verifyRetrievalEvidence(query: string, evidence: RetrievalEvidence[]): EvidenceAssessment {
  if (!query.trim() || evidence.length === 0) {
    return { status: 'insufficient', confidence: 0, evidenceCount: 0, supportedCount: 0 };
  }
  const lexicalQuery = buildLexicalQuery(query);
  const values = evidence.map(item => {
    const lexical = lexicalScore(lexicalQuery, item.text);
    const supplied = Number.isFinite(item.score) ? Math.max(0, Math.min(1, item.score)) : 0;
    return Math.max(lexical, supplied * 0.85);
  });
  const supportedCount = values.filter(value => value >= 0.3).length;
  const confidence = values.reduce((sum, value) => sum + value, 0) / values.length;
  const status = confidence >= 0.32 && supportedCount > 0 ? 'supported' : confidence >= 0.12 ? 'partial' : 'insufficient';
  return { status, confidence, evidenceCount: evidence.length, supportedCount };
}
