/** Deterministic ranking metrics for offline RAG regression fixtures. */
export function recallAtK(relevantIds: string[], rankedIds: string[], k: number): number {
  if (relevantIds.length === 0 || k <= 0) return 0;
  const relevant = new Set(relevantIds);
  const hits = rankedIds.slice(0, Math.floor(k)).filter((id) => relevant.has(id)).length;
  return hits / relevant.size;
}

/** Mean reciprocal rank across query result lists; queries with no hit contribute zero. */
export function meanReciprocalRank(relevantIds: string[], rankedLists: string[][]): number {
  if (rankedLists.length === 0 || relevantIds.length === 0) return 0;
  const relevant = new Set(relevantIds);
  const total = rankedLists.reduce((sum, ranked) => {
    const index = ranked.findIndex((id) => relevant.has(id));
    return sum + (index < 0 ? 0 : 1 / (index + 1));
  }, 0);
  return total / rankedLists.length;
}
