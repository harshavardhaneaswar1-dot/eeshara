const FOLLOW_UP_REFERENCE = /\b(it|its|that|this|they|them|those|these|there|same|above|previous|former|latter|one|ones|continue|more|again|why|how about|what about|which one|and then|also)\b/i;

type RetrievalTurn = { role: string; text: string };

/** Add a small recent-history window when a short follow-up depends on prior context. */
export function buildRetrievalQuery(
  currentQuestion: string,
  previousTurns: RetrievalTurn[],
): string {
  const question = currentQuestion.trim();
  if (!question || (question.length >= 90 && !FOLLOW_UP_REFERENCE.test(question))) {
    return question;
  }
  const context = previousTurns
    .slice(-5)
    .map((turn) => {
      const text = turn.text.trim().slice(-900);
      if (!text) return '';
      return `${turn.role === 'assistant' || turn.role === 'bot' ? 'Assistant' : 'User'}: ${text}`;
    })
    .filter(Boolean)
    .join('\\n')
    .slice(-2600);
  return context ? `${context}\\nCurrent user question: ${question}`.slice(-3600) : question;
}
