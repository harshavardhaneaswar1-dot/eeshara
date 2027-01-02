import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Curated prebuilt Gemini Live voices. The Voices API exposes 2,000+ entries
 * (`GET /v1beta/voices?type=prebuilt`), but a short bundled list keeps the
 * picker instant and works offline. Ids are what setup accepts as
 * `prebuiltVoiceConfig.voiceName`; `languageCode` conditions the accent.
 *
 * Voices are grouped into two picker categories — Boys (male) and Girls
 * (female) — with distinct voices in each; Auto lets the server choose.
 */
export type LiveVoiceGender = 'male' | 'female';

export type LiveVoiceOption = {
  /** Stable id saved in storage; `auto` lets the server pick. */
  id: string;
  /** Value sent as prebuiltVoiceConfig.voiceName; null for auto. */
  voiceName: string | null;
  /** BCP-47 language to condition the voice on; null for auto. */
  languageCode: string | null;
  /** Picker category; null for Auto. */
  gender: LiveVoiceGender | null;
  label: string;
  accent: string;
  description: string;
};

export const AUTO_LIVE_VOICE_ID = 'auto';

export const LIVE_VOICE_OPTIONS: readonly LiveVoiceOption[] = [
  // Auto — server default
  {
    id: AUTO_LIVE_VOICE_ID,
    voiceName: null,
    languageCode: null,
    gender: null,
    label: 'Auto',
    accent: 'Server default',
    description: 'Let Gemini choose a natural voice for the conversation.',
  },

  // Boys — male voices
  {
    id: 'puck',
    voiceName: 'puck',
    languageCode: 'en-US',
    gender: 'male',
    label: 'Puck',
    accent: 'English · General American',
    description: 'Upbeat, energetic and cheerful · rich, approachable tone.',
  },
  {
    id: 'charon',
    voiceName: 'charon',
    languageCode: 'en-US',
    gender: 'male',
    label: 'Charon',
    accent: 'English · General American',
    description: 'Informative and steady · low pitch.',
  },
  {
    id: 'fenrir',
    voiceName: 'fenrir',
    languageCode: 'en-US',
    gender: 'male',
    label: 'Fenrir',
    accent: 'English · General American',
    description: 'Excitable, high-energy and passionate · lower-middle pitch.',
  },
  {
    id: 'orus',
    voiceName: 'orus',
    languageCode: 'en-US',
    gender: 'male',
    label: 'Orus',
    accent: 'English · General American',
    description: 'Firm, serious and no-nonsense · lower-middle pitch.',
  },
  {
    id: 'achird',
    voiceName: 'achird',
    languageCode: 'en-US',
    gender: 'male',
    label: 'Achird',
    accent: 'English · General American',
    description: 'Friendly, approachable and warm · lower-middle pitch.',
  },
  {
    id: 'algenib',
    voiceName: 'algenib',
    languageCode: 'en-US',
    gender: 'male',
    label: 'Algenib',
    accent: 'English · General American',
    description: 'Gravelly, grounded and hard-hitting · low pitch.',
  },
  {
    id: 'en-in-assistant-1',
    voiceName: 'en-in-assistant-1',
    languageCode: 'en-IN',
    gender: 'male',
    label: 'Digital Assistant 1 · Indian English',
    accent: 'English · Indian (Hinglish)',
    description: 'Engaging and empathic friend · male.',
  },
  {
    id: 'hi-in-assistant-1',
    voiceName: 'hi-in-assistant-1',
    languageCode: 'hi-IN',
    gender: 'male',
    label: 'Digital Assistant 1 · Hindi',
    accent: 'Hindi/Urdu · Delhi',
    description: 'Conversational best friend with dry humor · male.',
  },
  {
    id: 'te-in-assistant-8',
    voiceName: 'te-in-assistant-8',
    languageCode: 'te-IN',
    gender: 'male',
    label: 'Digital Assistant 8 · Telugu',
    accent: 'Telugu',
    description: 'Warm, energetic sibling from Andhra Pradesh · male.',
  },

  // Girls — female voices
  {
    id: 'kore',
    voiceName: 'kore',
    languageCode: 'en-US',
    gender: 'female',
    label: 'Kore',
    accent: 'English · General American',
    description: 'Firm, direct and authoritative · medium pitch.',
  },
  {
    id: 'zephyr',
    voiceName: 'zephyr',
    languageCode: 'en-US',
    gender: 'female',
    label: 'Zephyr',
    accent: 'English · General American',
    description: 'Bright, positive and forward-looking · higher pitch.',
  },
  {
    id: 'aoede',
    voiceName: 'aoede',
    languageCode: 'en-US',
    gender: 'female',
    label: 'Aoede',
    accent: 'English · General American',
    description: 'Breezy, light and relaxed · medium pitch.',
  },
  {
    id: 'leda',
    voiceName: 'leda',
    languageCode: 'en-US',
    gender: 'female',
    label: 'Leda',
    accent: 'English · General American',
    description: 'Youthful, vibrant and energetic · higher pitch.',
  },
  {
    id: 'achernar',
    voiceName: 'achernar',
    languageCode: 'en-US',
    gender: 'female',
    label: 'Achernar',
    accent: 'English · General American',
    description: 'Soft, calm and soothing · higher pitch.',
  },
  {
    id: 'sulafat',
    voiceName: 'sulafat',
    languageCode: 'en-US',
    gender: 'female',
    label: 'Sulafat',
    accent: 'English · General American',
    description: 'Warm, inviting and comforting · medium pitch.',
  },
  {
    id: 'en-in-assistant-3',
    voiceName: 'en-in-assistant-3',
    languageCode: 'en-IN',
    gender: 'female',
    label: 'Digital Assistant 3 · Indian English',
    accent: 'English · Indian (Hinglish)',
    description: 'Warm and engaging parent · female.',
  },
  {
    id: 'hi-in-assistant-12',
    voiceName: 'hi-in-assistant-12',
    languageCode: 'hi-IN',
    gender: 'female',
    label: 'Digital Assistant 12 · Hindi',
    accent: 'Hindi/Urdu · Delhi',
    description: 'Friendly best friend with a thoughtful tone · female.',
  },
  {
    id: 'te-in-assistant-5',
    voiceName: 'te-in-assistant-5',
    languageCode: 'te-IN',
    gender: 'female',
    label: 'Digital Assistant 5 · Telugu',
    accent: 'Telugu',
    description: 'Approachable, caring parent · female.',
  },
  {
    id: 'ta-in-assistant-1',
    voiceName: 'ta-in-assistant-1',
    languageCode: 'ta-IN',
    gender: 'female',
    label: 'Digital Assistant 1 · Tamil',
    accent: 'Tamil',
    description: 'Warm and engaging sibling · female.',
  },
];

export type LiveVoiceGroup = {
  key: 'auto' | 'boys' | 'girls';
  /** Section heading; null for the trailing Auto row at the top. */
  title: string | null;
  options: readonly LiveVoiceOption[];
};

/** Picker sections: Auto first, then the two gender categories. */
export const LIVE_VOICE_GROUPS: readonly LiveVoiceGroup[] = [
  {
    key: 'auto',
    title: null,
    options: LIVE_VOICE_OPTIONS.filter((option) => option.gender === null),
  },
  {
    key: 'boys',
    title: 'Boys',
    options: LIVE_VOICE_OPTIONS.filter((option) => option.gender === 'male'),
  },
  {
    key: 'girls',
    title: 'Girls',
    options: LIVE_VOICE_OPTIONS.filter((option) => option.gender === 'female'),
  },
];

export const DEFAULT_LIVE_VOICE_ID = AUTO_LIVE_VOICE_ID;

export function liveVoiceOption(id: string): LiveVoiceOption {
  return (
    LIVE_VOICE_OPTIONS.find((option) => option.id === id) ??
    LIVE_VOICE_OPTIONS[0]
  );
}

/** `@music` prefix keeps the setting inside resetAppData's wipe. */
const STORAGE_KEY = '@music:live-voice-v1';

export async function loadLiveVoice(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw && LIVE_VOICE_OPTIONS.some((option) => option.id === raw)) {
      return raw;
    }
    return DEFAULT_LIVE_VOICE_ID;
  } catch {
    return DEFAULT_LIVE_VOICE_ID;
  }
}

export async function saveLiveVoice(id: string): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, id);
  } catch {
    // The picker still works for this session if storage refuses the write.
  }
}
