import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { getArtistProfile, getLanguageTrendingSongs } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { topArtistsFor } from '@/data/top-artists';
import type { LanguageCode } from '@/state/preferences';
import { languageLabel } from '@/state/preferences';
import { matchesLanguage } from '@/utils/language-rank';
import { normalizeText } from '@/utils/track-text';

/**
 * The home Artists shelf built from JioSaavn itself. Song rows already carry
 * what this needs — "which voices are on the trending feed" (`artist`
 * credits) and "which language" (`language` tag) — so the shelf derives its
 * own list instead of serving a frozen one. The language chosen on the welcome
 * setup page is the only feed: every row is already in that language, so
 * singers are simply ranked by their play counts there, then verified against
 * the artist search — which confirms the entity exists *and* returns the
 * profile photo in the same call.
 *
 * Cold starts paint the last known list (persisted per language in
 * AsyncStorage) while the fresh one loads; when JioSaavn is unreachable the
 * static curated list in `@/data/top-artists` renders with initial-letter
 * circles — the shelf never goes empty.
 */

type Snapshot = {
  names: string[];
  images: Record<string, string>;
};

const CREDIT_SPLIT = /\s*(?:[,;/|]|\bfeat\.?\b|\bft\.?\b|\band\b)\s*/gi;

/**
 * AsyncStorage key for the per-language snapshot. Lives under the `@music`
 * prefix so "Reset app" wipes it with everything else.
 */
const storageKey = (code: LanguageCode): string => `@music/topArtists-${code}`;

/** Session memory of the last derived list per language — a revisit of the
 *  home tab paints instantly instead of waiting for storage round-trips. */
const memory = new Map<LanguageCode, Snapshot>();

/* Candidates cap: verification is one artist-search call per name, so the
 * feed's headline singers get checked, not the whole cast of extras. */
const MAX_CANDIDATES = 24;
const MAX_ARTISTS = 20;
const VERIFY_BATCH = 4;

/** Names too short to be a person, plus the usual credit noise. */
function isNotAPerson(key: string): boolean {
  return key.length < 3 || key === 'unknown artist' || key.includes('various');
}

/**
 * Ranks every credited artist on the language's trending feed by play count.
 * The feed is already language-scoped; `matchesLanguage` stays as a guard so
 * an untagged row can never leak a foreign name onto the shelf. Credit lists
 * are split into individual names before weighting.
 */
function collectCandidates(
  tracks: Track[],
  label: string,
): { key: string; display: string; weight: number }[] {
  const tallies = new Map<string, number>();
  const displays = new Map<string, string>();
  const seenIds = new Set<string>();

  for (const track of tracks) {
    const id = `${track.source}:${track.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    if (!matchesLanguage(track, label)) continue;

    const weight = track.playCount && track.playCount > 0 ? track.playCount : 1;
    for (const piece of track.artist.split(CREDIT_SPLIT)) {
      const display = piece.trim();
      const key = normalizeText(display);
      if (!key || isNotAPerson(key)) continue;
      tallies.set(key, (tallies.get(key) ?? 0) + weight);
      if (!displays.has(key)) displays.set(key, display);
    }
  }

  return [...tallies.entries()]
    .map(([key, weight]) => ({ key, display: displays.get(key) ?? key, weight }))
    .filter((entry) => entry.weight > 0)
    .sort((left, right) => right.weight - left.weight || left.display.localeCompare(right.display))
    .slice(0, MAX_CANDIDATES);
}

/**
 * The derivation itself: feed → weights → verify. `onProgress` fires after
 * every verified batch so the shelf fills in a few cards at a time, the same
 * progressive reveal the old photo hook had. Throws when the feed itself is
 * unreachable or when nothing verifies — both read as "fall back".
 */
async function deriveTopArtists(
  code: LanguageCode,
  onProgress: (snapshot: Snapshot) => void,
): Promise<Snapshot> {
  const label = languageLabel(code);
  const tracks = await getLanguageTrendingSongs(label);
  if (tracks.length === 0) {
    throw new Error('No trending songs to derive artists from.');
  }

  const candidates = collectCandidates(tracks, label);
  const names: string[] = [];
  const images: Record<string, string> = {};
  const taken = new Set<string>();

  const flush = (): void => onProgress({ names: [...names], images: { ...images } });

  for (let index = 0; index < candidates.length; index += VERIFY_BATCH) {
    const batch = candidates.slice(index, index + VERIFY_BATCH);
    const verified = await Promise.allSettled(
      batch.map((candidate) => getArtistProfile(candidate.display)),
    );
    verified.forEach((result, offset) => {
      if (result.status !== 'fulfilled' || !result.value) return;
      const canonical = normalizeText(result.value.name);
      if (!canonical || taken.has(canonical)) return;
      taken.add(canonical);
      names.push(result.value.name);
      if (result.value.image) images[result.value.name] = result.value.image;
    });
    flush();
    if (names.length >= MAX_ARTISTS) break;
  }

  if (names.length === 0) throw new Error('No artists verified.');
  return { names: names.slice(0, MAX_ARTISTS), images };
}

/** Reads one persisted snapshot, tolerating the disk's surprises. */
function decodeSnapshot(raw: string | null): Snapshot | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { names, images } = parsed as Partial<Snapshot>;
    if (!Array.isArray(names)) return null;
    const clean: string[] = [];
    const cleanImages: Record<string, string> = {};
    for (const name of names) {
      if (typeof name !== 'string' || name.length === 0) continue;
      clean.push(name);
      const image = images?.[name];
      if (typeof image === 'string' && image.length > 0) cleanImages[name] = image;
    }
    return clean.length > 0 ? { names: clean, images: cleanImages } : null;
  } catch {
    return null;
  }
}

export function useTopArtists(code: LanguageCode): Snapshot {
  const [state, setState] = useState<Snapshot>(() => memory.get(code) ?? { names: [], images: {} });

  // Language switch paints the new language's snapshot during render (React's
  // adjust-state-during-render pattern) — a synchronous setState inside the
  // effect body would be the cascading-render the linter forbids.
  const [prevCode, setPrevCode] = useState<LanguageCode>(code);
  if (prevCode !== code) {
    setPrevCode(code);
    setState(memory.get(code) ?? { names: [], images: {} });
  }

  useEffect(() => {
    let cancelled = false;

    const serve = (snapshot: Snapshot): void => {
      if (cancelled) return;
      memory.set(code, snapshot);
      setState(snapshot);
    };

    // Cold start: the persisted snapshot paints before any network call.
    AsyncStorage.getItem(storageKey(code))
      .then((raw) => {
        const snapshot = decodeSnapshot(raw);
        if (snapshot) serve(snapshot);
      })
      .catch(() => {
        // statusless section — a failed read just means a later first paint
      });

    deriveTopArtists(code, serve)
      .then((snapshot) => {
        serve(snapshot);
        // Derivation done: persist so the next cold start paints instantly.
        AsyncStorage.setItem(storageKey(code), JSON.stringify(snapshot)).catch(() => {
          // best-effort — session memory covers this session either way
        });
      })
      .catch(() => {
        // Offline or JioSaavn trouble: keep whatever is painted (persisted or
        // memory); nothing painted yet gets the curated static names.
        if (!memory.get(code)?.names.length) {
          const fallback: Snapshot = { names: [...topArtistsFor(code)], images: {} };
          serve(fallback);
        }
      });
  }, [code]);

  return state;
}
