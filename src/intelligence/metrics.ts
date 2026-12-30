import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@music:ai-intelligence-metrics-v1';
const MAX_RECORDS = 200;

export type IntelligenceMetricInput = {
  success: boolean;
  durationMs: number;
  retrievalMs: number;
  promptTokensEstimate: number;
  retrievedTokensEstimate: number;
  summarySavingsTokensEstimate: number;
  completionTokensEstimate: number;
  providerAttempts: { provider: string; model: string }[];
  model?: string;
  memoryFacts: number;
  conversationExcerpts: number;
  documentChunks: number;
  conversationRelevance: number | null;
  attachmentCount: number;
  retrievalEvidenceStatus?: 'supported' | 'partial' | 'insufficient';
  retrievalEvidenceCount?: number;
  retrievalSecondPassUsed?: boolean;
  failureKind?: string;
};

export type IntelligenceMetric = IntelligenceMetricInput & {
  id: string;
  createdAt: number;
};

let writeQueue: Promise<void> = Promise.resolve();

function finite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function normalizeMetric(value: unknown): IntelligenceMetric | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<IntelligenceMetric>;
  if (
    typeof item.id !== 'string' ||
    typeof item.createdAt !== 'number' ||
    typeof item.success !== 'boolean' ||
    !Array.isArray(item.providerAttempts)
  ) return null;
  return {
    id: item.id,
    createdAt: item.createdAt,
    success: item.success,
    durationMs: finite(item.durationMs),
    retrievalMs: finite(item.retrievalMs),
    promptTokensEstimate: finite(item.promptTokensEstimate),
    retrievedTokensEstimate: finite(item.retrievedTokensEstimate),
    summarySavingsTokensEstimate: finite(item.summarySavingsTokensEstimate),
    completionTokensEstimate: finite(item.completionTokensEstimate),
    providerAttempts: item.providerAttempts
      .filter((attempt) => Boolean(attempt && typeof attempt.provider === 'string' && typeof attempt.model === 'string'))
      .slice(0, 20)
      .map((attempt) => ({
        provider: attempt.provider.slice(0, 40),
        model: attempt.model.slice(0, 80),
      })),
    model: typeof item.model === 'string' ? item.model.slice(0, 80) : undefined,
    memoryFacts: finite(item.memoryFacts),
    conversationExcerpts: finite(item.conversationExcerpts),
    documentChunks: finite(item.documentChunks),
    conversationRelevance:
      typeof item.conversationRelevance === 'number' && Number.isFinite(item.conversationRelevance)
        ? Math.max(0, Math.min(1, item.conversationRelevance))
        : null,
    attachmentCount: finite(item.attachmentCount),
    retrievalEvidenceStatus:
      item.retrievalEvidenceStatus === 'supported' || item.retrievalEvidenceStatus === 'partial' || item.retrievalEvidenceStatus === 'insufficient'
        ? item.retrievalEvidenceStatus
        : undefined,
    retrievalEvidenceCount: finite(item.retrievalEvidenceCount),
    retrievalSecondPassUsed: item.retrievalSecondPassUsed === true,
    failureKind: typeof item.failureKind === 'string' ? item.failureKind.slice(0, 60) : undefined,
  };
}

/**
 * Stores numeric, content-free AI telemetry. Prompt text, retrieved text, file
 * names, API keys and raw provider error messages are never recorded here.
 */
export async function recordIntelligenceMetric(input: IntelligenceMetricInput): Promise<void> {
  const now = Date.now();
  const record = normalizeMetric({
    ...input,
    id: now.toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    createdAt: now,
  });
  if (!record) return;

  const task = writeQueue.then(async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      let existing: IntelligenceMetric[] = [];
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          existing = Array.isArray(parsed)
            ? parsed.map(normalizeMetric).filter((item): item is IntelligenceMetric => item !== null)
            : [];
        } catch {
          existing = [];
        }
      }
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([record, ...existing].slice(0, MAX_RECORDS)));
    } catch {
      // Metrics are best effort and must never interfere with a chat turn.
    }
  });
  writeQueue = task.catch(() => undefined);
  await task;
}

export async function getIntelligenceMetrics(): Promise<IntelligenceMetric[]> {
  await writeQueue.catch(() => undefined);
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMetric)
      .filter((item): item is IntelligenceMetric => item !== null)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_RECORDS);
  } catch {
    return [];
  }
}

export async function clearIntelligenceMetrics(): Promise<void> {
  const task = writeQueue.then(async () => {
    try {
      await AsyncStorage.removeItem(STORAGE_KEY);
    } catch {
      // Clearing telemetry is best effort, like recording it.
    }
  });
  writeQueue = task.catch(() => undefined);
  await task;
}
