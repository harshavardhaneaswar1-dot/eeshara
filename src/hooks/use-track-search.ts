import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { searchTracks } from '@/api/jiosaavn';
import { fetchSuggestions } from '@/api/suggest';
import type { Track } from '@/api/types';
import { getYouTubeStats, searchYouTube, type YouTubeStats } from '@/api/youtube';
import {
  addSearchHistory,
  clearSearchHistory,
  loadSearchHistory,
  removeSearchHistory,
} from '@/state/search-history';
import { getLanguage, languageLabel, onLanguageChange } from '@/state/preferences';
import { languageFromQuery } from '@/utils/query-language';
import { fetchWithRecovery } from '@/utils/search-recovery';
import { rankJiosaavnRows } from '@/utils/jiosaavn-rank';
import { rankYouTubeRows } from '@/utils/youtube-rank';

export type SearchStatus = 'idle' | 'loading' | 'success' | 'error';
export type SearchSource = 'combine' | 'jiosaavn' | 'youtube';

/**
 * Suggestions are the only thing typing triggers. They appear once he stops
 * (this pause) and below 2 characters the endpoint is all noise.
 */
const SUGGEST_DEBOUNCE_MS = 250;
const SUGGEST_MIN_CHARS = 2;

export type SearchOutcome = {
  query: string;
  source: SearchSource;
  tracks: Track[];
  error: string | null;
};

/** 1:1 alternation: jio[0], yt[0], jio[1], yt[1]… the exhausted side's tail appends. */
function alternate(jio: Track[], yt: Track[]): Track[] {
  const out: Track[] = [];
  const max = Math.max(jio.length, yt.length);
  for (let i = 0; i < max; i += 1) {
    if (i < jio.length) out.push(jio[i]);
    if (i < yt.length) out.push(yt[i]);
  }
  return out;
}

/**
 * Every history write is a read-modify-write over AsyncStorage, so two writes
 * issued in the same tick (submit + tap a suggestion, submit twice) both read
 * the same stored list and the second `setItem` clobbers the first. Chaining
 * the calls keeps them strictly ordered. The queue is module-scoped because
 * `search-history.ts` is the shared store, not the hook, that owns the data.
 */
let historyWrites: Promise<unknown> = Promise.resolve();

function enqueueHistoryWrite<T>(write: () => Promise<T>): Promise<T> {
  // Run on both settle paths — one failed write must not stall the queue.
  const result = historyWrites.then(write, write);
  historyWrites = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/**
 * Text/language rules per source: JioSaavn rows are ordered by title match
 * with the preferred language breaking ties (rankJiosaavnRows); YouTube rows
 * keep raw views order here and are re-sorted by likes/views/date later in
 * the background stats pass. Combine ranks only its JioSaavn half.
 *
 * The preference is read from the query itself when it names a language
 * ("kalyani song in hindi" → Hindi); with no language word it is the saved
 * setting, exactly as before.
 */
export async function runSearch(query: string, source: SearchSource): Promise<SearchOutcome> {
  const pref = languageFromQuery(query) ?? languageLabel(getLanguage());

  if (source === 'jiosaavn') {
    const fetched = await fetchWithRecovery(query, (q) => searchTracks(q, 40));
    return { query, source, tracks: rankJiosaavnRows(fetched, query, pref), error: null };
  }

  if (source === 'youtube') {
    const tracks = await fetchWithRecovery(query, (q) => searchYouTube(q, 40));
    return { query, source, tracks, error: null };
  }

  const [jiosaavnResult, youtubeResult] = await Promise.allSettled([
    fetchWithRecovery(query, (q) => searchTracks(q, 40)),
    fetchWithRecovery(query, (q) => searchYouTube(q, 40)),
  ]);

  const jiosaavn = jiosaavnResult.status === 'fulfilled' ? jiosaavnResult.value : [];
  const youtube = youtubeResult.status === 'fulfilled' ? youtubeResult.value : [];

  if (jiosaavn.length === 0 && youtube.length === 0) {
    if (jiosaavnResult.status === 'rejected' || youtubeResult.status === 'rejected') {
      const failure =
        jiosaavnResult.status === 'rejected'
          ? jiosaavnResult.reason
          : youtubeResult.status === 'rejected'
            ? (youtubeResult as PromiseRejectedResult).reason
            : null;
      throw failure instanceof Error ? failure : new Error('Search failed.');
    }
    return { query, source, tracks: [], error: null };
  }

  return {
    query,
    source,
    tracks: alternate(rankJiosaavnRows(jiosaavn, query, pref), youtube),
    error: null,
  };
}

/** Only the visible head of the YouTube list gets the per-video stats pass. */
const YT_STATS_TOP = 15;
const YT_STATS_BATCH = 8;

/**
 * Likes + publish date need one `player` call per video (the search response
 * carries neither), so the pass is batched and every failure is swallowed —
 * a video without stats simply ranks as statless. Cached 30 min upstream.
 */
async function fetchStatsMap(videoIds: string[]): Promise<Record<string, YouTubeStats>> {
  const map: Record<string, YouTubeStats> = {};
  for (let i = 0; i < videoIds.length; i += YT_STATS_BATCH) {
    const batch = videoIds.slice(i, i + YT_STATS_BATCH);
    const results = await Promise.allSettled(batch.map((id) => getYouTubeStats(id)));
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') map[batch[index]] = result.value;
    });
  }
  return map;
}

export function useTrackSearch() {
  const [query, setQueryState] = useState('');
  // The query the visible results belong to. Typing never touches it — only an
  // explicit action does (Search button, suggestion chip, mood chip). That one
  // rule is what stops a slow typist from firing a JioSaavn + YouTube search
  // on every keystroke.
  const [submitted, setSubmitted] = useState('');
  const [source, setSource] = useState<SearchSource>('combine');
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const [rankLanguage, setRankLanguage] = useState(() => languageLabel(getLanguage()));
  const seqRef = useRef(0);
  const rankedRef = useRef<SearchOutcome | null>(null);
  // Suggestions are tagged with the query that produced them — a chip list
  // fetched for "kes" must never render under "kesh" while the new fetch is
  // still in flight.
  const [suggest, setSuggest] = useState<{ query: string; items: string[] }>({
    query: '',
    items: [],
  });
  const suggestSeqRef = useRef(0);

  const trimmed = query.trim();

  useEffect(() => {
    let cancelled = false;
    loadSearchHistory().then((items) => {
      if (!cancelled) setHistory(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Language was applied at fetch time — a settled list would keep the old
  // ranking after the user changes it in Settings, so re-run the query.
  // Boot hydration also emits when storage disagrees with the default, so the
  // badge catches up without a synchronous setState in the effect body.
  useEffect(() => {
    return onLanguageChange(() => {
      setRankLanguage(languageLabel(getLanguage()));
      if (!submitted) return;
      setOutcome(null);
      setRetryToken((token) => token + 1);
    });
  }, [submitted]);

  // Explicit search: runs when a query is submitted, when the source tab or
  // language changes, or on retry — never on a keystroke. No debounce is
  // needed because a submission is already a deliberate act, and it fires
  // immediately so the Search press feels instant.
  useEffect(() => {
    const seq = ++seqRef.current;
    if (!submitted) return;

    runSearch(submitted, source)
      .then((result) => {
        if (seq !== seqRef.current) return;
        setOutcome(result);
      })
      .catch((err: unknown) => {
        if (seq !== seqRef.current) return;
        setOutcome({
          query: submitted,
          source,
          tracks: [],
          error: err instanceof Error ? err.message : 'Search failed.',
        });
      });
  }, [submitted, source, retryToken]);

  // Query suggestions: a separate, faster debounce and its own seq guard, so
  // a slow suggest response can't overwrite a newer keystroke's chips. Runs
  // beside the search, never in it — fetchSuggestions resolves to [] on any
  // failure, so this can't produce or clear an error state. Nothing is reset
  // synchronously here: results are tagged with their query, and the getter
  // below only hands over a list whose query matches the box, so chips for an
  // old (or too-short) query simply stop rendering on the next keystroke.
  useEffect(() => {
    const seq = ++suggestSeqRef.current;
    if (trimmed.length < SUGGEST_MIN_CHARS) return;

    const timer = setTimeout(() => {
      fetchSuggestions(trimmed).then((items) => {
        if (seq !== suggestSeqRef.current) return;
        setSuggest({ query: trimmed, items });
      });
    }, SUGGEST_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [trimmed]);

  // Typing only — never searches. Clearing the box also drops the submitted
  // query, so an empty box returns to history instead of leaving results for
  // text that no longer exists.
  const setQuery = useCallback((value: string) => {
    setQueryState(value);
    if (!value.trim()) setSubmitted('');
  }, []);

  /**
   * The one path that searches: the Search button, a suggestion chip or a
   * mood chip. Fills the box, submits the text (the effect above picks that
   * up immediately) and records history in the same act — so history only
   * ever grows with queries he actually ran, never half-typed fragments.
   */
  const submit = useCallback(
    (value?: string) => {
      const next = (value ?? query).trim();
      if (!next) return;
      setQueryState(next);
      if (next === submitted) {
        // Same text re-submitted — the state wouldn't change, so force the
        // search effect to run again (Search pressed twice = refresh), and
        // drop the old outcome so the screen shows the spinner, not a stale
        // error/results list while it loads.
        setOutcome(null);
        setRetryToken((token) => token + 1);
      }
      setSubmitted(next);
      enqueueHistoryWrite(() => addSearchHistory(next)).then(setHistory);
    },
    [query, submitted],
  );

  // For deliberately searching *without* changing the box — tapping a result
  // still logs the query that found it.
  const recordQuery = useCallback(
    (value?: string) => {
      const next = (value ?? query).trim();
      if (!next) return;
      enqueueHistoryWrite(() => addSearchHistory(next)).then(setHistory);
    },
    [query],
  );

  const retry = useCallback(() => {
    if (!submitted) return;
    setOutcome(null);
    setRetryToken((token) => token + 1);
  }, [submitted]);

  const removeHistory = useCallback((item: string) => {
    enqueueHistoryWrite(() => removeSearchHistory(item)).then(setHistory);
  }, []);

  const clearHistory = useCallback(() => {
    enqueueHistoryWrite(clearSearchHistory).then(() => setHistory([]));
  }, []);

  // Box text that differs from what's on screen — the state in which chips
  // are useful (he's typed something he hasn't searched yet).
  const hasPending = trimmed.length > 0 && trimmed !== submitted;
  const settled = outcome !== null && outcome.query === submitted && outcome.source === source;
  // Idle covers both an empty box and typed-but-not-submitted text: until he
  // acts, there is nothing to load.
  const status: SearchStatus = !trimmed || !submitted
    ? 'idle'
    : settled
      ? outcome.error
        ? 'error'
        : 'success'
      : 'loading';

  // Background YouTube re-rank: results are already visible in views-order;
  // once stats land the YT half re-sorts by likes/views/date exactly once per
  // settled outcome. JioSaavn rows never move — the combined list is rebuilt
  // by re-interleaving the untouched Jio side with the ranked YT side. Any
  // failure leaves the views-order list as-is.
  useEffect(() => {
    if (!settled || !outcome || outcome.error !== null) return;
    if (rankedRef.current === outcome) return;
    const ytRows = outcome.tracks.filter((t): t is Extract<Track, { source: 'youtube' }> => t.source === 'youtube');
    if (ytRows.length === 0) {
      rankedRef.current = outcome;
      return;
    }
    rankedRef.current = outcome;
    const outcomeAtStart = outcome;
    let cancelled = false;

    fetchStatsMap(ytRows.slice(0, YT_STATS_TOP).map((row) => row.videoId)).then((statsById) => {
      if (cancelled || rankedRef.current !== outcomeAtStart) return;
      const rankedYt = rankYouTubeRows(ytRows, statsById);
      const unchanged = rankedYt.every((row, i) => row === ytRows[i]);
      if (unchanged) return;
      const rest = outcomeAtStart.tracks.filter((row) => row.source !== 'youtube');
      const tracks =
        outcomeAtStart.source === 'youtube' ? rankedYt : alternate(rest, rankedYt);
      const next = { ...outcomeAtStart, tracks };
      rankedRef.current = next;
      setOutcome(next);
    });

    return () => {
      cancelled = true;
    };
  }, [settled, outcome]);

  // What the last submission produced — JioSaavn rows already ordered by
  // rankJiosaavnRows (derivatives dropped, top artists first, native language
  // preferred). Deliberately not gated on `settled`: while a fresh submission
  // is still loading these stay on screen instead of blanking to a spinner.
  const tracks = useMemo(() => outcome?.tracks ?? [], [outcome]);

  // What the list ranks by: a language word in the box beats the saved
  // setting, so the badge flips the instant "in hindi" is typed — and
  // `runSearch` applies the same rule to the submitted text.
  const activeLanguage = languageFromQuery(query) || rankLanguage;

  return {
    query,
    setQuery,
    submit,
    hasPending,
    source,
    setSource,
    rankLanguage: activeLanguage,
    tracks,
    // Only a list that belongs to the text in the box *and* hasn't been
    // submitted yet — chips exist to start a search, so they vanish the
    // moment he's searched and come back when he edits again.
    suggestions: suggest.query === trimmed && hasPending ? suggest.items : [],
    status,
    error: settled ? outcome.error : null,
    retry,
    recordQuery,
    history,
    removeHistory,
    clearHistory,
  };
}
