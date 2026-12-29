import { estimateTextTokens } from '@/intelligence/compression/context-budget';

export type ContextParts = {
  summary: string;
  memory: string;
  retrieved: string;
  documents: string;
  estimatedTokens: number;
};

/**
 * Token budgets for auxiliary context. These are sized to hold the actual
 * retrieval limits (3-4 excerpts, 4 document chunks, a full summary) so
 * retrieval results are not immediately thrown away.
 */
export const CONTEXT_PART_TOKEN_LIMITS = {
  summary: 900,
  memory: 450,
  retrieved: 800,
  documents: 900,
} as const;

/** UTF-16-safe slice that never splits a surrogate pair. */
function sliceSafe(value: string, maxChars: number): string {
  const end = Math.max(0, Math.min(value.length, maxChars));
  if (end <= 0) return '';
  if (end < value.length) {
    const code = value.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) return value.slice(0, end - 1);
  }
  return value.slice(0, end);
}

/** Clips one block while keeping leading [Source ...] citation header lines intact. */
function clipPreservingHeader(block: string, maxChars: number): string {
  const value = block.trim();
  if (value.length <= maxChars) return value;
  const lines = value.split('\n');
  const headerLines: string[] = [];
  let index = 0;
  while (index < lines.length && /^\[[^\]]+\]$/.test(lines[index].trim())) {
    headerLines.push(lines[index].trim());
    index += 1;
  }
  const header = headerLines.length > 0 ? `${headerLines.join('\n')}\n` : '';
  if (header.length >= maxChars) return sliceSafe(header, maxChars).trim();
  const body = lines.slice(index).join('\n').trim();
  const room = maxChars - header.length;
  if (room <= 0) return header.trim();
  const clipped = sliceSafe(body, room);
  if (clipped.length === body.length) return `${header}${clipped}`.trim();
  const boundary = Math.max(clipped.lastIndexOf('\n'), clipped.lastIndexOf(' '));
  const cut = boundary > room * 0.6 ? clipped.slice(0, boundary) : clipped;
  return `${header}${cut.trim()}`.trim();
}

function fitText(text: string, tokenLimit: number): string {
  const value = text.trim();
  const maxChars = Math.max(0, tokenLimit * 4);
  if (value.length <= maxChars) return value;

  // Prefer keeping whole result blocks (each with its citation header) rather
  // than slicing through the middle of the first result only.
  const blocks = value.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  if (blocks.length > 1) {
    const kept: string[] = [];
    let used = 0;
    for (const block of blocks) {
      const separator = kept.length > 0 ? 2 : 0;
      if (used + separator + block.length <= maxChars) {
        kept.push(block);
        used += separator + block.length;
        continue;
      }
      if (kept.length === 0) kept.push(clipPreservingHeader(block, maxChars));
      break;
    }
    if (kept.length > 0) return kept.join('\n\n').trim();
  }

  return clipPreservingHeader(value, maxChars);
}

/**
 * Bounds auxiliary context so memory and retrieval cannot crowd out the
 * protected recent conversation or the model's response budget. Whole
 * retrieval results are kept where possible and citation headers survive
 * truncation.
 */
export function optimizeContextParts(input: {
  summary?: string;
  memory?: string;
  retrieved?: string;
  documents?: string;
}): ContextParts {
  const summary = fitText(input.summary ?? '', CONTEXT_PART_TOKEN_LIMITS.summary);
  const memory = fitText(input.memory ?? '', CONTEXT_PART_TOKEN_LIMITS.memory);
  const retrieved = fitText(input.retrieved ?? '', CONTEXT_PART_TOKEN_LIMITS.retrieved);
  const documents = fitText(input.documents ?? '', CONTEXT_PART_TOKEN_LIMITS.documents);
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
