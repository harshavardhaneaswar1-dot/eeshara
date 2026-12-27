import { estimateTextTokens } from '@/intelligence/compression/context-budget';

export type ContextParts = {
  summary: string;
  memory: string;
  retrieved: string;
  documents: string;
  estimatedTokens: number;
};

function fitText(text: string, tokenLimit: number): string {
  const value = text.trim();
  const maxChars = Math.max(0, tokenLimit * 4);
  if (value.length <= maxChars) return value;
  const clipped = value.slice(0, maxChars);
  const boundary = clipped.lastIndexOf(' ');
  return (boundary > maxChars * 0.75 ? clipped.slice(0, boundary) : clipped).trim();
}

/**
 * Bounds auxiliary context so memory and retrieval cannot crowd out the
 * protected recent conversation or the model's response budget.
 */
export function optimizeContextParts(input: {
  summary?: string;
  memory?: string;
  retrieved?: string;
  documents?: string;
}): ContextParts {
  const summary = fitText(input.summary ?? '', 650);
  const memory = fitText(input.memory ?? '', 200);
  const retrieved = fitText(input.retrieved ?? '', 350);
  const documents = fitText(input.documents ?? '', 350);
  return {
    summary,
    memory,
    retrieved,
    documents,
    estimatedTokens:
      estimateTextTokens(summary) +
      estimateTextTokens(memory) +
      estimateTextTokens(retrieved) +
      estimateTextTokens(documents),
  };
}
