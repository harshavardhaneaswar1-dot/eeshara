import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'eeshara.diagnostics.v1';
const MAX_ENTRIES = 150;
let writeQueue: Promise<void> = Promise.resolve();

export type DiagnosticEntry = {
  id: string;
  timestamp: string;
  level: 'error' | 'warning' | 'crash';
  source: string;
  category?: string;
  message: string;
  stack?: string;
  details?: string;
};

type DiagnosticInput = Omit<DiagnosticEntry, 'id' | 'timestamp'>;

function redact(value: string): string {
  return value
    .replace(/(api[_-]?key|access[_-]?token|refresh[_-]?token|authorization)(\\s*[:=]\\s*)[^\\s,;]+/gi, '$1$2[REDACTED]')
    .replace(/Bearer\\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/https?:\\/\\/([^\\s?]+)\\?[^\\s]*/gi, 'https://$1?[QUERY_REDACTED]')
    .slice(0, 12000);
}

export async function recordDiagnostic(input: DiagnosticInput): Promise<void> {
  const entry: DiagnosticEntry = {
    ...input,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    message: redact(input.message),
    stack: input.stack ? redact(input.stack) : undefined,
    details: input.details ? redact(input.details) : undefined,
  };
  // Serialize read-modify-write operations so simultaneous minor errors don't overwrite one another.
  writeQueue = writeQueue.then(async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const current: DiagnosticEntry[] = raw ? JSON.parse(raw) : [];
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([entry, ...current].slice(0, MAX_ENTRIES)));
    } catch {
      // Diagnostics must never interrupt the app's normal error handling.
    }
  });
  await writeQueue;
}

export async function getDiagnostics(): Promise<DiagnosticEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DiagnosticEntry[]) : [];
  } catch {
    return [];
  }
}

export async function clearDiagnostics(): Promise<void> {
  writeQueue = writeQueue.then(async () => {
    try { await AsyncStorage.removeItem(STORAGE_KEY); } catch { /* best effort */ }
  });
  await writeQueue;
}

export async function recordError(
  source: string,
  error: unknown,
  level: DiagnosticEntry['level'] = 'error',
  category = 'runtime',
): Promise<void> {
  const value = error instanceof Error ? error : new Error(String(error));
  await recordDiagnostic({ level, source, category, message: value.message || String(error), stack: value.stack });
}
