import type { LanguageCode } from '@/state/preferences';

/**
 * Curated per-language playback-singer lists for the home Artists shelf.
 * Research-backed (JioSaavn/Gaana charts, Spotify Wrapped 2025) — composers,
 * music directors, rappers and re-dubbed-version credits are deliberately
 * excluded; only singers. Order roughly follows current chart presence.
 */
const TELUGU: readonly string[] = [
  'Sid Sriram',
  'Anirudh Ravichander',
  'Shreya Ghoshal',
  'Rahul Sipligunj',
  'Mangli',
  'Kaala Bhairava',
  'S.P. Balasubrahmanyam',
  'K.S. Chithra',
  'Anurag Kulkarni',
  'Nakash Aziz',
  'Armaan Malik',
  'Sunitha',
  'Geetha Madhuri',
  'Haricharan',
  'Mano',
  'Kousalya',
  'Sameera Bharadwaj',
  'Aditi Bhavaraju',
  'Nutana Mohan',
  'S.P. Charan',
];

const HINDI: readonly string[] = [
  'Arijit Singh',
  'Shreya Ghoshal',
  'Sonu Nigam',
  'Neha Kakkar',
  'Jubin Nautiyal',
  'Armaan Malik',
  'Tulsi Kumar',
  'Shankar Mahadevan',
  'Alka Yagnik',
  'Udit Narayan',
  'Kumar Sanu',
  'Kishore Kumar',
  'Lata Mangeshkar',
  'Sachet Tandon',
  'Parampara Tandon',
  'Vishal Mishra',
  'Palak Muchhal',
  'Darshan Raval',
  'Stebin Ben',
  'Asees Kaur',
];

const TAMIL: readonly string[] = [
  'Anirudh Ravichander',
  'Sid Sriram',
  'Shashaa Tirupati',
  'Chinmayi',
  'Haricharan',
  'Shweta Mohan',
  'Nakash Aziz',
  'Pradeep Kumar',
  'Sean Roldan',
  'Leon James',
  'Karthik',
  'Vijay Prakash',
  'Abhay Jodhpurkar',
  'Arjun Chandy',
  'Jonita Gandhi',
  'Saindhavi',
  'Maria Roe Vincent',
  'Anthony Daasan',
  'Harini',
  'S.P. Charan',
];

const ENGLISH: readonly string[] = [
  'Taylor Swift',
  'The Weeknd',
  'Drake',
  'Billie Eilish',
  'Bruno Mars',
  'Ariana Grande',
  'Ed Sheeran',
  'Justin Bieber',
  'Eminem',
  'Kendrick Lamar',
  'Post Malone',
  'Dua Lipa',
  'SZA',
  'Olivia Rodrigo',
  'Sabrina Carpenter',
  'Coldplay',
  'Imagine Dragons',
  'Lady Gaga',
  'The Kid LAROI',
  'Katy Perry',
];

export const TOP_ARTISTS: Record<LanguageCode, readonly string[]> = {
  te: TELUGU,
  hi: HINDI,
  ta: TAMIL,
  en: ENGLISH,
};

/** Artist list for a language code — English when the code is unknown. */
export function topArtistsFor(language: LanguageCode): readonly string[] {
  return TOP_ARTISTS[language] ?? TOP_ARTISTS.en;
}
