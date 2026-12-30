import { lexicalTerms } from '@/intelligence/retrieval/lexical';

export type KnowledgeGraphNode = { term: string; weight: number };
export type KnowledgeGraphEdge = { from: string; to: string; weight: number };
export type LightweightKnowledgeGraph = { nodes: KnowledgeGraphNode[]; edges: KnowledgeGraphEdge[] };

/** Builds a request-scoped co-occurrence graph; it stores no personal content. */
export function buildLightweightKnowledgeGraph(passages: string[], maxNodes = 48): LightweightKnowledgeGraph {
  const weights = new Map<string, number>();
  const edges = new Map<string, number>();
  for (const passage of passages.slice(0, 24)) {
    const terms = lexicalTerms(passage, { distinct: true }).filter(term => term.length >= 3).slice(0, 16);
    for (const term of terms) weights.set(term, (weights.get(term) ?? 0) + 1);
    for (let i = 0; i < terms.length; i += 1) {
      for (let j = i + 1; j < terms.length; j += 1) {
        const [a, b] = [terms[i], terms[j]].sort();
        const key = a + '\u0000' + b;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
  }
  const nodes = [...weights].sort((a, b) => b[1] - a[1]).slice(0, Math.max(1, maxNodes))
    .map(([term, weight]) => ({ term, weight }));
  const allowed = new Set(nodes.map(node => node.term));
  const graphEdges = [...edges].map(([key, weight]) => {
    const [from, to] = key.split('\u0000');
    return { from, to, weight };
  }).filter(edge => allowed.has(edge.from) && allowed.has(edge.to) && edge.weight > 0)
    .sort((a, b) => b.weight - a.weight).slice(0, 96);
  return { nodes, edges: graphEdges };
}

/** Suggests a few terms connected to the original query, never arbitrary graph walks. */
export function expandQueryFromGraph(query: string, graph: LightweightKnowledgeGraph, maxTerms = 4): string {
  const queryTerms = new Set(lexicalTerms(query, { distinct: true }));
  const scores = new Map<string, number>();
  for (const edge of graph.edges) {
    if (queryTerms.has(edge.from) && !queryTerms.has(edge.to)) scores.set(edge.to, (scores.get(edge.to) ?? 0) + edge.weight);
    if (queryTerms.has(edge.to) && !queryTerms.has(edge.from)) scores.set(edge.from, (scores.get(edge.from) ?? 0) + edge.weight);
  }
  const additions = [...scores].sort((a, b) => b[1] - a[1]).slice(0, Math.max(0, maxTerms)).map(([term]) => term);
  return additions.length ? query.trim() + ' ' + additions.join(' ') : query.trim();
}
