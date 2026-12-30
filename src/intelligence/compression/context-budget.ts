import type { ChatSessionMessage } from '@/state/chat-sessions';

/**
 * Soft total prompt budget for conversation history + auxiliary context.
 * Sized so the protected 20 recent messages, older raw turns and the bounded
 * retrieval/summary blocks can coexist without starving one another.
 */
export const CONVERSATION_CONTEXT_BUDGET_TOKENS = 8_000;
export const COMPRESSION_THRESHOLD_RATIO = 0.7;
export const PRESERVED_RECENT_MESSAGES = 20;

export type FallbackBudgetOverflow = { protectedMessageCount: number; requiredTokens: number; availableTokens: number };

export type CompressionAssessment = {
  shouldCompress: boolean;
  protectedStart: number;
  uncoveredMessages: ChatSessionMessage[];
  estimatedContextTokens: number;
  thresholdTokens: number;
};

/**
 * Conservative cross-provider estimate. This is a budget heuristic, not an
 * exact Gemini/NVIDIA tokenizer; provider limits and output reserve are handled
 * separately by the request adapter.
 */
export function estimateTextTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function estimateMessageTokens(messages: ChatSessionMessage[]): number {
  return messages.reduce(
    (total, message) => total + estimateTextTokens(message.text) + 4,
    0,
  );
}

export function assessCompression(
  messages: ChatSessionMessage[],
  summaryText = '',
  coveredMessageCount = 0,
  additionalContextText = '',
): CompressionAssessment {
  const protectedStart = Math.max(0, messages.length - PRESERVED_RECENT_MESSAGES);
  const covered = Math.min(Math.max(0, coveredMessageCount), protectedStart);
  const uncoveredMessages = messages.slice(covered, protectedStart);
  const recentMessages = messages.slice(protectedStart);
  const estimatedContextTokens =
    estimateTextTokens(summaryText) +
    estimateTextTokens(additionalContextText) +
    estimateMessageTokens(uncoveredMessages) +
    estimateMessageTokens(recentMessages);
  const thresholdTokens = Math.floor(
    CONVERSATION_CONTEXT_BUDGET_TOKENS * COMPRESSION_THRESHOLD_RATIO,
  );

  return {
    shouldCompress:
      uncoveredMessages.length > 0 && estimatedContextTokens >= thresholdTokens,
    protectedStart,
    uncoveredMessages,
    estimatedContextTokens,
    thresholdTokens,
  };
}

/**
 * If compression is unavailable, keep the protected 20 messages no matter
 * what. Add older raw turns only while they fit the soft budget.
 */
export function buildFallbackHistory(
  messages: ChatSessionMessage[],
  reservedContextTokens = 0,
  onProtectedWindowOverflow?: (details: FallbackBudgetOverflow) => void,
): ChatSessionMessage[] {
  const recent = messages.slice(-PRESERVED_RECENT_MESSAGES);
  const availableTokens = Math.max(
    0,
    CONVERSATION_CONTEXT_BUDGET_TOKENS - Math.max(0, reservedContextTokens),
  );
  let used = estimateMessageTokens(recent);
  if (used > availableTokens) onProtectedWindowOverflow?.({ protectedMessageCount: recent.length, requiredTokens: used, availableTokens });
  const older: ChatSessionMessage[] = [];

  for (let index = messages.length - PRESERVED_RECENT_MESSAGES - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    const cost = estimateMessageTokens([message]);
    if (used + cost > availableTokens) break;
    older.unshift(message);
    used += cost;
  }

  return [...older, ...recent];
}
