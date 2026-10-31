import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ProviderId } from '@/state/api-keys';

/** The single NVIDIA pick exposed in the dropdown. */
export const NVIDIA_MODEL_ID = 'nvidia-nemotron-3.5-lightning' as const;

/**
 * Picker entries plus the hidden Gemini models Auto can fall back to. The
 * hidden ids never appear in the dropdown, but replies still report them so
 * the chip can say which model answered.
 */
export type ChatModelId =
  | 'auto'
  | typeof NVIDIA_MODEL_ID
  | 'gemini-3.5-flash-lite'
  | 'gemini-3.1-flash-lite';

export type ChatModelOption = {
  id: ChatModelId;
  /** Provider API model name; null for Auto. */
  apiModel: string | null;
  /** Full name shown in the picker sheet. */
  label: string;
  /** Compact name shown on the chat-header chip. */
  short: string;
  hint: string;
  /** Which saved key the option needs; null for auto. */
  provider: ProviderId | null;
  /** False for text-only routes; the picker hides them when files are attached. */
  supportsAttachments?: boolean;
};

/**
 * What the picker offers: Gemini Auto and NVIDIA. Only free-tier routes are
 * listed; paid-only Gemini models stay removed.
 */
export const CHAT_MODELS: readonly ChatModelOption[] = [
  {
    id: 'auto',
    apiModel: null,
    label: 'Gemini Auto',
    short: 'Auto',
    hint: '3.5 Flash-Lite → 3.1 Flash-Lite',
    provider: null,
  },
  {
    id: NVIDIA_MODEL_ID,
    apiModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'NVIDIA Nemotron 3.5 Lightning',
    short: 'Nemotron 3.5',
    hint: 'NVIDIA free tier · text only',
    provider: 'nvidia',
    supportsAttachments: false,
  },
];

/**
 * Auto's two free Gemini models, kept out of the dropdown. The old concrete
 * picks migrate to Auto, but their labels still resolve here so a reply can be
 * shown as "Auto · 3.1 Flash-Lite".
 */
export const GEMINI_MODELS: readonly ChatModelOption[] = [
  {
    id: 'gemini-3.5-flash-lite',
    apiModel: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    short: '3.5 Flash-Lite',
    hint: 'fastest free tier · recommended',
    provider: 'gemini',
  },
  {
    id: 'gemini-3.1-flash-lite',
    apiModel: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash-Lite',
    short: '3.1 Flash-Lite',
    hint: 'cheap · high volume',
    provider: 'gemini',
  },
];

const ALL_MODELS: readonly ChatModelOption[] = [...CHAT_MODELS, ...GEMINI_MODELS];

export function chatModel(id: ChatModelId): ChatModelOption {
  return ALL_MODELS.find((option) => option.id === id) ?? CHAT_MODELS[0];
}

/** The '@music' prefix keeps the choice inside resetAppData's wipe. */
const STORAGE_KEY = '@music:chat-model-v1';

function isPickerModelId(value: unknown): value is ChatModelId {
  return CHAT_MODELS.some((option) => option.id === value);
}

export async function loadChatModel(): Promise<ChatModelId> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    // Older builds let the user pin a concrete Gemini model. Auto now covers
    // both of them, so a legacy pick collapses onto it instead of resurrecting
    // a hidden dropdown entry.
    return isPickerModelId(raw) ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

export async function saveChatModel(id: ChatModelId): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, id);
  } catch {
    // The picker still works for this session if storage refuses the write.
  }
}
