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
 * cover. Entries without a `youtubeId` would render as "coming soon"
 * placeholder cards — only linked moods are kept in the list.
 *
 * Only Telugu is curated so far — an empty list hides the whole section for
 * any other language instead of showing mismatched playlists.
 */
const TELUGU: readonly MoodPlaylist[] = [
  { key: 'morning-vibes', label: 'Morning Vibes', youtubeId: 'PLGOkZIktCKUI' },
  { key: 'romantic', label: 'Romantic', youtubeId: 'PLQn5oMqUGb04' },
  { key: 'mass-songs', label: 'Mass Songs', youtubeId: 'PLE4vY1kjwX_A' },
  { key: 'party-mode', label: 'Party Mode', youtubeId: 'PLSyp1yaoOJec' },
  { key: 'item', label: 'Item', youtubeId: 'PLYWU7isXilIM' },
  { key: 'wine', label: 'Wine', youtubeId: 'PLC3hdsr1x6u0' },
  { key: 'love-failure', label: 'Love Failure', youtubeId: 'PLaDNLR1SN53Q' },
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
