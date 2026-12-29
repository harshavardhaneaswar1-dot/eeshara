import { recordDiagnostic } from '@/state/diagnostics';

const DEDUPE_WINDOW_MS = 30_000;
const recentIssues = new Map<string, number>();

/**
 * Records an intelligence-layer failure (embedding outage, retrieval fallback,
 * PDF batch failure) in the Diagnostics screen without ever throwing. Repeated
 * identical failures are de-duplicated so an offline device does not write a
 * diagnostic record on every chat turn.
 */
export function recordIntelligenceIssue(
  source: string,
  error: unknown,
  details?: string,
): void {
  try {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : 'Unknown intelligence error';
    const key = `${source}:${message}`;
    const now = Date.now();
    const last = recentIssues.get(key);
    if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return;
    recentIssues.set(key, now);
    if (recentIssues.size > 60) {
      for (const [entryKey, timestamp] of recentIssues) {
        if (now - timestamp >= DEDUPE_WINDOW_MS) recentIssues.delete(entryKey);
      }
    }
    void recordDiagnostic({
      level: 'warning',
      source: 'AI',
      category: source.slice(0, 80),
      message: message.slice(0, 500) || 'Unknown intelligence error',
      details: details?.slice(0, 2000),
    }).catch(() => undefined);
  } catch {
    // Diagnostics must never break retrieval.
  }
}
