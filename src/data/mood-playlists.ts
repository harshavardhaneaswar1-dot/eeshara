import type { LanguageCode } from '@/state/preferences';

export type MoodPlaylist = {
  key: string;
  label: string;
  youtubeId: string;
};

/**
 * Hand-picked YouTube playlists behind the home Mood shelf. Curated rather
 * than searched: JioSaavn returns a generic decade playlist whenever it can't
 * match a mood phrase, so three of the eleven moods showed the same wrong
 * cover. Each link was verified to load and to actually match its mood.
 *
 * Only Telugu is curated so far — an empty list hides the whole section for
 * any other language instead of showing mismatched playlists.
 */
const TELUGU: readonly MoodPlaylist[] = [
  { key: 'romantic', label: 'Romantic', youtubeId: 'PLts5vXm_Z8sXQCRhMFWdwREMR79bi20Jf' },
  { key: 'active', label: 'Active', youtubeId: 'PLVTGGu4azNcBTohgJLRp82pLqTLBD8P7z' },
  { key: 'wine', label: 'Wine', youtubeId: 'PLYOOd6QshAVBLtBSg0S6_qyWe4W_EXSoB' },
  { key: 'item', label: 'Item', youtubeId: '' },
  { key: 'love-failure', label: 'Love Failure', youtubeId: '' },
  { key: 'mass-entry', label: 'Mass Entry', youtubeId: '' },
  { key: 'night-vibes', label: 'Night Vibes', youtubeId: '' },
  { key: 'gym-mode', label: 'Gym Mode', youtubeId: '' },
  { key: 'party-mode', label: 'Party Mode', youtubeId: '' },
  { key: 'one-side-love', label: 'One-Side Love', youtubeId: '' },
  { key: 'mass-songs', label: 'Mass Songs', youtubeId: '' },
  { key: 'chill', label: 'Chill', youtubeId: '' },
  { key: 'morning-vibes', label: 'Morning Vibes', youtubeId: '' },
  { key: 'rainy-day', label: 'Rainy Day', youtubeId: '' },
  { key: 'travel', label: 'Travel', youtubeId: '' },
  { key: 'devotional', label: 'Devotional', youtubeId: '' },
  { key: 'melody', label: 'Melody', youtubeId: '' },
  { key: 'dj-mix', label: 'DJ Mix', youtubeId: '' },
];

const MOOD_PLAYLISTS: Record<LanguageCode, readonly MoodPlaylist[]> = {
  te: TELUGU,
  hi: [],
  ta: [],
  en: [],
};

/** Curated moods for a language, or an empty list when none are set up. Entries
 *  without a link yet are kept — they render as coming-soon placeholder cards
 *  and turn real the moment a `youtubeId` is filled in. */
export function moodPlaylistsFor(language: LanguageCode): readonly MoodPlaylist[] {
  return MOOD_PLAYLISTS[language] ?? [];
}
