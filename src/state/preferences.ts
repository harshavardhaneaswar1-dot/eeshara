import AsyncStorage from '@react-native-async-storage/async-storage';

export type LanguageCode = 'te' | 'hi' | 'ta' | 'en';
export type CountryCode = 'IN' | 'US' | 'GB' | 'AE' | 'SA' | 'QA' | 'MY' | 'SG' | 'CA' | 'AU';

export type Preferences = {
  name: string;
  language: LanguageCode;
  country: CountryCode;
};

export const LANGUAGES: { code: LanguageCode; label: string; native: string }[] = [
  { code: 'te', label: 'Telugu', native: 'తెలుగు' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी' },
  { code: 'ta', label: 'Tamil', native: 'தமிழ்' },
  { code: 'en', label: 'English', native: 'EN' },
];

export const COUNTRIES: { code: CountryCode; label: string; native: string }[] = [
  { code: 'IN', label: 'India', native: 'IN' },
  { code: 'US', label: 'USA', native: 'US' },
  { code: 'GB', label: 'UK', native: 'GB' },
  { code: 'AE', label: 'UAE', native: 'AE' },
  { code: 'SA', label: 'Saudi Arabia', native: 'SA' },
  { code: 'QA', label: 'Qatar', native: 'QA' },
  { code: 'MY', label: 'Malaysia', native: 'MY' },
  { code: 'SG', label: 'Singapore', native: 'SG' },
  { code: 'CA', label: 'Canada', native: 'CA' },
  { code: 'AU', label: 'Australia', native: 'AU' },
];

export const DEFAULT_COUNTRY: CountryCode = 'IN';

const NAME_KEY = '@music/name';
const LANGUAGE_KEY = '@music/language';
const COUNTRY_KEY = '@music/country';
const QUALITY_KEY = '@music/audioQuality';
const AUTOPLAY_KEY = '@music/autoplay';

export type AudioQuality = '96' | '320';

/**
 * Synchronous snapshot of the chosen region for the API modules, which need
 * the value inside already-async requests (YouTube `gl`, JioSaavn `cc`) and
 * cannot await storage per call. Hydrated by `loadPreferences` at boot and by
 * `savePreferences` on every edit.
 */
let activeCountry: CountryCode = DEFAULT_COUNTRY;

export function getCountry(): CountryCode {
  return activeCountry;
}

/**
 * Same snapshot pattern for the chosen language — read by the search ranker,
 * which runs synchronously on already-fetched results.
 */
let activeLanguage: LanguageCode = 'en';

export function getLanguage(): LanguageCode {
  return activeLanguage;
}

/** Stream quality snapshot for the audio resolver — 320 default, 96 data-saver. */
let activeQuality: AudioQuality = '320';

export function getAudioQuality(): AudioQuality {
  return activeQuality;
}

export async function setAudioQuality(quality: AudioQuality): Promise<void> {
  activeQuality = quality;
  try {
    await AsyncStorage.setItem(QUALITY_KEY, quality);
  } catch {
    // in-memory snapshot still applies for this session
  }
}

/**
 * Whether a fresh song should pull a related mix after it starts. The player
 * reads this snapshot synchronously, so the toggle applies without a reload.
 */
let activeAutoplay = true;

export function getAutoplay(): boolean {
  return activeAutoplay;
}

export async function setAutoplay(enabled: boolean): Promise<void> {
  activeAutoplay = enabled;
  try {
    await AsyncStorage.setItem(AUTOPLAY_KEY, enabled ? '1' : '0');
  } catch {
    // in-memory snapshot still applies for this session
  }
}

/**
 * Restores the in-memory snapshots to their defaults. resetAppData wipes
 * AsyncStorage, but these module-level mirrors would otherwise keep serving
 * the pre-reset values for the rest of the session.
 */
export function resetPreferencesSnapshots(): void {
  const languageChanged = activeLanguage !== 'en';
  activeCountry = DEFAULT_COUNTRY;
  activeLanguage = 'en';
  activeQuality = '320';
  activeAutoplay = true;
  if (languageChanged) emitLanguageChange();
}

/** Display label for a language code — what JioSaavn tags its rows with. */
export function languageLabel(code: LanguageCode): string {
  return LANGUAGES.find((lang) => lang.code === code)?.label ?? 'English';
}

function isLanguageCode(value: string): value is LanguageCode {
  return LANGUAGES.some((lang) => lang.code === value);
}

function isCountryCode(value: string): value is CountryCode {
  return COUNTRIES.some((country) => country.code === value);
}

/**
 * Set when the most recent `loadPreferences` read threw. `loadPreferences`
 * returns `null` for both "no profile saved" and "storage read failed", so
 * callers that show a profile need this to tell the two apart.
 */
let preferencesLoadFailed = false;

/** True when the most recent `loadPreferences` attempt failed to read storage. */
export function isPreferencesLoadFailed(): boolean {
  return preferencesLoadFailed;
}

export async function loadPreferences(): Promise<Preferences | null> {
  try {
    const entries = await AsyncStorage.multiGet([
      NAME_KEY,
      LANGUAGE_KEY,
      COUNTRY_KEY,
      QUALITY_KEY,
      AUTOPLAY_KEY,
    ]);
    const name = entries[0][1];
    const language = entries[1][1];
    const country = entries[2][1];
    const quality = entries[3][1];
    const autoplay = entries[4][1];
    preferencesLoadFailed = false;
    const previous = activeLanguage;
    // Hydrate the synchronous snapshots even when the profile is incomplete —
    // a language picked without a saved name must still drive search ranking.
    if (language && isLanguageCode(language)) activeLanguage = language;
    if (quality === '96' || quality === '320') activeQuality = quality;
    if (autoplay === '0' || autoplay === '1') activeAutoplay = autoplay === '1';
    const resolved: CountryCode = country && isCountryCode(country) ? country : DEFAULT_COUNTRY;
    activeCountry = resolved;
    if (activeLanguage !== previous) emitLanguageChange();
    if (name && language && isLanguageCode(language)) {
      // Installs from before country existed keep working: they read as IN
      // until the user picks a region in Settings.
      return { name, language, country: resolved };
    }
    return null;
  } catch {
    preferencesLoadFailed = true;
    return null;
  }
}

/**
 * Applies the language immediately — tapping a language card in Settings
 * takes effect for the next search without waiting for Save. Only the
 * language key is written; name/region stay as they are until saved.
 */
export async function applyLanguage(code: LanguageCode): Promise<void> {
  const changed = activeLanguage !== code;
  activeLanguage = code;
  try {
    await AsyncStorage.setItem(LANGUAGE_KEY, code);
  } catch {
    // in-memory snapshot still applies for this session
  }
  if (changed) emitLanguageChange();
}

export async function savePreferences(
  name: string,
  language: LanguageCode,
  country: CountryCode,
): Promise<void> {
  const changed = activeLanguage !== language;
  activeCountry = country;
  activeLanguage = language;
  await AsyncStorage.multiSet([
    [NAME_KEY, name],
    [LANGUAGE_KEY, language],
    [COUNTRY_KEY, country],
  ]);
  if (changed) emitLanguageChange();
}

/**
 * Search ranks rows by the language snapshot at fetch time, so results
 * already on screen would keep the old order after a language change.
 * Subscribers (the search hook) re-run the settled query on this signal.
 */
type LanguageListener = () => void;
const languageListeners = new Set<LanguageListener>();

export function onLanguageChange(listener: LanguageListener): () => void {
  languageListeners.add(listener);
  return () => {
    languageListeners.delete(listener);
  };
}

function emitLanguageChange(): void {
  for (const listener of languageListeners) listener();
}
