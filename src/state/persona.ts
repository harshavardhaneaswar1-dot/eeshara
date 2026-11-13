import AsyncStorage from '@react-native-async-storage/async-storage';

export type Persona = {
  name: string;
  /** One-paragraph personality description the assistant follows. */
  description: string;
};

const STORAGE_KEY = '@music:persona-v1';

export const DEFAULT_PERSONA: Persona = {
  name: '',
  description: '',
};

function isPersona(value: unknown): value is Persona {
  if (!value || typeof value !== 'object') return false;
  const persona = value as Partial<Persona>;
  return typeof persona.name === 'string' && typeof persona.description === 'string';
}

type PersonaListener = () => void;
const personaListeners = new Set<PersonaListener>();

export function onPersonaChange(listener: PersonaListener): () => void {
  personaListeners.add(listener);
  return () => {
    personaListeners.delete(listener);
  };
}

function emitPersonaChange(): void {
  for (const listener of personaListeners) {
    try {
      listener();
    } catch {
      // listener failure must not stop others
    }
  }
}

/**
 * Persona lives beside the rest of the app's local data (AsyncStorage, `@music`
 * prefix) — same wipe path as chats and preferences via resetAppData.
 */
export async function loadPersona(): Promise<Persona> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PERSONA };
    const parsed: unknown = JSON.parse(raw);
    if (!isPersona(parsed)) return { ...DEFAULT_PERSONA };
    return { name: parsed.name, description: parsed.description };
  } catch {
    return { ...DEFAULT_PERSONA };
  }
}

export async function savePersona(persona: Persona): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(persona));
  emitPersonaChange();
}
