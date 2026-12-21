/**
 * Lightweight API key verification — fires one cheap request per provider
 * and resolves to `{ ok: true }` or `{ ok: false, reason: string }`.
 *
 * Every call uses a 10 s timeout and never throws; callers can safely
 * `await verifyKey(...)` without a try/catch.
 */

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: string };

// ── helpers ────────────────────────────────────────────────────────────────

function withTimeout(ms: number): AbortController {
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl;
}

function httpReason(status: number): string {
  if (status === 400) return 'Invalid key or bad request';
  if (status === 401 || status === 403) return 'Key rejected — invalid or expired';
  if (status === 429) return 'Quota exceeded / rate limited';
  if (status >= 500) return 'Provider server error — try again later';
  return `Unexpected status (${status})`;
}

async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const raw = await response.text();
    if (!raw) return httpReason(response.status);
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (data && typeof data === 'object') {
      const err = data.error;
      if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
        return (err as { message: string }).message;
      }
      if (typeof err === 'string' && err.trim()) return err.trim();
      if (typeof data.detail === 'string' && data.detail.trim()) return data.detail.trim();
      if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
    }
  } catch {
    // ignore parse error and fall back to status code description
  }
  return httpReason(response.status);
}

// ── Gemini ─────────────────────────────────────────────────────────────────

async function verifyGemini(key: string): Promise<VerifyResult> {
  const ctrl = withTimeout(10_000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=1`;
    const response = await fetch(url, { signal: ctrl.signal });
    if (response.ok) return { ok: true };
    const reason = await extractErrorMessage(response);
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'Network error — check your connection' };
  }
}

// ── NVIDIA ─────────────────────────────────────────────────────────────────

async function verifyNvidia(key: string): Promise<VerifyResult> {
  const ctrl = withTimeout(10_000);
  try {
    const response = await fetch('https://integrate.api.nvidia.com/v1/models', {
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
      },
    });
    if (response.ok) return { ok: true };
    const reason = await extractErrorMessage(response);
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'Network error — check your connection' };
  }
}

// ── FreeAI ─────────────────────────────────────────────────────────────────

async function verifyFreeAi(key: string): Promise<VerifyResult> {
  const ctrl = withTimeout(10_000);
  try {
    const response = await fetch('https://www.freeai.com/api/v1/models', {
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
      },
    });
    if (response.ok) return { ok: true };
    const reason = await extractErrorMessage(response);
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'Network error — check your connection' };
  }
}

// ── Tavily ─────────────────────────────────────────────────────────────────

async function verifyTavily(key: string): Promise<VerifyResult> {
  const ctrl = withTimeout(10_000);
  try {
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        api_key: key,
        query: 'ping',
        max_results: 1,
        search_depth: 'basic',
        include_answer: false,
        include_raw_content: false,
      }),
    });
    if (response.ok) return { ok: true };
    const reason = await extractErrorMessage(response);
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'Network error — check your connection' };
  }
}

// ── entry point ────────────────────────────────────────────────────────────

export type VerifiableProviderId = 'gemini' | 'nvidia' | 'freeai' | 'tavily';

/**
 * Runs a cheap test request for the given provider key.
 * Always resolves (never rejects). Callers should not await this during
 * the debounce window — call it after the key has been written to SecureStore.
 */
export async function verifyKey(
  id: VerifiableProviderId,
  key: string,
): Promise<VerifyResult> {
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, reason: 'Key is empty' };

  switch (id) {
    case 'gemini':
      return verifyGemini(trimmed);
    case 'nvidia':
      return verifyNvidia(trimmed);
    case 'freeai':
      return verifyFreeAi(trimmed);
    case 'tavily':
      return verifyTavily(trimmed);
  }
}
