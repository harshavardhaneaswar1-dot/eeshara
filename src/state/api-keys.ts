import * as SecureStore from 'expo-secure-store';

export type ProviderId = 'gemini' | 'nvidia' | 'freeai' | 'tavily';

export type Provider = {
  id: ProviderId;
  name: string;
  /** One-line role of the provider, shown under its name. */
  hint: string;
  /** Where the user creates or copies their key. */
  keyUrl: string;
  /** Example prefix shown in the empty input. */
  placeholder: string;
};

/**
 * The BYOK providers, in card order: Gemini and NVIDIA for model completions,
 * plus Tavily for agentic real-time web search.
 */
export const PROVIDERS: readonly Provider[] = [
  {
    id: 'gemini',
    name: 'Gemini',
    hint: 'Fast text · 3.5 Flash-Lite',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    placeholder: 'AIza…',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA',
    hint: 'Nemotron 3.5 Lightning · text only',
    keyUrl: 'https://build.nvidia.com/settings/api-keys',
    placeholder: 'nvapi-…',
  },
  {
    id: 'freeai',
    name: 'FreeAI',
    hint: 'Free OpenAI-compatible models · auto routes',
    keyUrl: 'https://www.freeai.com/settings/api',
    placeholder: 'fai_…',
  },
  {
    id: 'tavily',
    name: 'Tavily',
    hint: 'Real-time AI search & answers',
    keyUrl: 'https://app.tavily.com/home',
    placeholder: 'tvly-…',
  },
] as const;

export type ProviderKeys = Record<ProviderId, string | null>;

/** Each backup-capable provider gets a primary key plus four backups. */
export const KEY_SLOTS = 5;

/** Providers whose cards show the four backup key boxes. */
export const BACKUP_KEY_PROVIDERS = ['gemini', 'nvidia', 'freeai', 'tavily'] as const;
export type BackupProviderId = (typeof BACKUP_KEY_PROVIDERS)[number];

export function supportsBackupKeys(id: ProviderId): id is BackupProviderId {
  return (BACKUP_KEY_PROVIDERS as readonly string[]).includes(id);
}

export type KeyRing = {
  /** Five slots, primary first. Empty slots are null. */
  keys: (string | null)[];
  /** 1-based slot the next request should start at. */
  activeSlot: number;
};

/**
 * SecureStore keys may only contain letters, digits, dots, dashes and
 * underscores — hence no `@music:` prefix here (that's the AsyncStorage
 * convention).
 */
const STORAGE_PREFIX = 'music.apiKey.';

function storageKey(id: ProviderId): string {
  return `${STORAGE_PREFIX}${id}`;
}

function backupStorageKey(id: ProviderId): string {
  return `${STORAGE_PREFIX}${id}.backups`;
}

function slotStorageKey(id: ProviderId): string {
  return `${STORAGE_PREFIX}${id}.slot`;
}

export async function getApiKey(id: ProviderId): Promise<string | null> {
  try {
    const value = await SecureStore.getItemAsync(storageKey(id));
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export async function getAllApiKeys(): Promise<ProviderKeys> {
  // Groq and Exa were removed from the app; drop any credentials left behind
  // by older builds the first time keys are read.
  await clearLegacyKeys();
  const entries = await Promise.all(
    PROVIDERS.map(async (provider) => [provider.id, await getApiKey(provider.id)] as const),
  );
  return Object.fromEntries(entries) as ProviderKeys;
}

/**
 * Keys for availability checks (the model picker): a provider counts as
 * configured when any ring slot is filled, even if its primary box is empty.
 * The API keys screen uses `getAllApiKeys` instead so a backup never appears
 * in slot 1.
 */
export async function getAvailableApiKeys(): Promise<ProviderKeys> {
  const keys = await getAllApiKeys();
  await Promise.all(
    BACKUP_KEY_PROVIDERS.map(async (id) => {
      if (keys[id]) return;
      const backups = await getBackupKeys(id);
      keys[id] = backups.find((value) => value !== null) ?? null;
    }),
  );
  return keys;
}

/** Backups 2–5, in slot order; empty boxes are null. */
export async function getBackupKeys(id: ProviderId): Promise<(string | null)[]> {
  const empty = () => Array.from({ length: KEY_SLOTS - 1 }, () => null as string | null);
  try {
    const raw = await SecureStore.getItemAsync(backupStorageKey(id));
    if (!raw) return empty();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return empty();
    return Array.from({ length: KEY_SLOTS - 1 }, (_, index) => {
      const value = parsed[index];
      return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
    });
  } catch {
    return empty();
  }
}

// Rotation advances the cursor while a request is running; serialize writes so
// a slow earlier write cannot land after a later one and point back at a key
// that already failed.
let slotWrite: Promise<void> = Promise.resolve();

const KEY_RING_CACHE_TTL_MS = 30_000;
const keyRingCache = new Map<ProviderId, { value: KeyRing; expiresAt: number; revision: number }>();
const keyRingLoads = new Map<ProviderId, { revision: number; promise: Promise<KeyRing> }>();
const keyRingRevisions = new Map<ProviderId, number>();

function invalidateKeyRing(id: ProviderId): void {
  keyRingRevisions.set(id, (keyRingRevisions.get(id) ?? 0) + 1);
  keyRingCache.delete(id);
}

/** A provider's full key ring, primary first, plus the slot to start from. */
export async function getKeyRing(id: ProviderId): Promise<KeyRing> {
  await slotWrite.catch(() => undefined);
  const revision = keyRingRevisions.get(id) ?? 0;
  const cached = keyRingCache.get(id);
  if (cached && cached.revision === revision && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const pending = keyRingLoads.get(id);
  if (pending?.revision === revision) return pending.promise;

  const promise = (async () => {
    const [primary, backups, rawSlot] = await Promise.all([
      getApiKey(id),
      getBackupKeys(id),
      SecureStore.getItemAsync(slotStorageKey(id)).catch(() => null),
    ]);
    const parsed = Number(rawSlot);
    const value: KeyRing = {
      keys: [primary, ...backups].slice(0, KEY_SLOTS),
      activeSlot: Number.isInteger(parsed) && parsed >= 1 && parsed <= KEY_SLOTS ? parsed : 1,
    };
    if ((keyRingRevisions.get(id) ?? 0) === revision) {
      keyRingCache.set(id, { value, revision, expiresAt: Date.now() + KEY_RING_CACHE_TTL_MS });
    }
    return value;
  })();
  keyRingLoads.set(id, { revision, promise });
  try {
    return await promise;
  } finally {
    if (keyRingLoads.get(id)?.promise === promise) keyRingLoads.delete(id);
  }
}

// Backup edits debounce independently, so serialize the read-modify-write or
// two quick edits could overwrite each other's slot.
let backupWrite: Promise<void> = Promise.resolve();

async function writeBackupKey(id: ProviderId, slot: number, key: string): Promise<void> {
  const backups = await getBackupKeys(id);
  const trimmed = key.trim();
  backups[slot - 2] = trimmed.length > 0 ? trimmed : null;
  if (backups.every((value) => value === null)) {
    await SecureStore.deleteItemAsync(backupStorageKey(id));
    return;
  }
  await SecureStore.setItemAsync(backupStorageKey(id), JSON.stringify(backups));
}

/**
 * Saves one backup slot (2–5). An empty value removes it. Writes are queued so
 * editing two boxes at once cannot clobber the other.
 */
export function saveBackupKey(id: ProviderId, slot: number, key: string): Promise<void> {
  if (slot < 2 || slot > KEY_SLOTS) return Promise.resolve();
  const task = backupWrite.then(async () => {
    await writeBackupKey(id, slot, key);
    invalidateKeyRing(id);
  });
  backupWrite = task.catch(() => undefined);
  return task;
}

/** Remembers the slot the next request for this provider should start from. */
export function saveActiveSlot(id: ProviderId, slot: number): Promise<void> {
  const clamped = Math.min(KEY_SLOTS, Math.max(1, Math.round(slot)));
  invalidateKeyRing(id);
  const task = slotWrite.then(() =>
    SecureStore.setItemAsync(slotStorageKey(id), String(clamped)),
  );
  slotWrite = task.catch(() => undefined);
  return task;
}

/**
 * Saves a key (trimmed). An empty value removes it. Throws if SecureStore
 * refuses the write so the screen can keep the "Unsaved" state honest.
 */
export async function saveApiKey(id: ProviderId, key: string): Promise<void> {
  const trimmed = key.trim();
  if (!trimmed) {
    await SecureStore.deleteItemAsync(storageKey(id));
    invalidateKeyRing(id);
    return;
  }
  await SecureStore.setItemAsync(storageKey(id), trimmed);
  invalidateKeyRing(id);
}

/**
 * Providers this build no longer offers (Groq, then Exa). Deleting their keys
 * once keeps old credentials from surviving on the device forever.
 */
const REMOVED_PROVIDER_KEYS = [
  'music.apiKey.groq',
  'music.apiKey.groq.backups',
  'music.apiKey.groq.slot',
  'music.apiKey.exa',
  'music.apiKey.exa.backups',
  'music.apiKey.exa.slot',
];

let legacyCleanup: Promise<void> | null = null;

/** One-time removal of credentials saved by builds that still offered them. */
function clearLegacyKeys(): Promise<void> {
  legacyCleanup ??= Promise.all(
    REMOVED_PROVIDER_KEYS.map((key) =>
      SecureStore.deleteItemAsync(key).catch(() => undefined),
    ),
  ).then(() => undefined);
  return legacyCleanup;
}

/**
 * Keys for providers this build no longer offers. Deleting them on reset keeps
 * old OpenRouter, Z.AI, Mistral, Cloudflare and Exa credentials from surviving
 * on the device forever.
 */
const LEGACY_STORAGE_KEYS = [
  ...REMOVED_PROVIDER_KEYS,
  'music.apiKey.cloudflare',
  'music.apiKey.cloudflare.account',
  'music.apiKey.openrouter',
  'music.apiKey.zai',
  'music.apiKey.mistral',
];

/** Removes every provider key — used by the app-wide reset. */
export async function clearApiKeys(): Promise<void> {
  // Let a debounced backup write finish first, or it could recreate the ring
  // right after the reset deletes it. Same for the rotation cursor.
  await Promise.all([backupWrite.catch(() => undefined), slotWrite.catch(() => undefined)]);
  await Promise.all([
    ...PROVIDERS.map((provider) =>
      SecureStore.deleteItemAsync(storageKey(provider.id)).catch(() => undefined),
    ),
    ...BACKUP_KEY_PROVIDERS.flatMap((id) => [
      SecureStore.deleteItemAsync(backupStorageKey(id)).catch(() => undefined),
      SecureStore.deleteItemAsync(slotStorageKey(id)).catch(() => undefined),
    ]),
    ...LEGACY_STORAGE_KEYS.map((key) =>
      SecureStore.deleteItemAsync(key).catch(() => undefined),
    ),
  ]);
  for (const provider of PROVIDERS) invalidateKeyRing(provider.id);
}
