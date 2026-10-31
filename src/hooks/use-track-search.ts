import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { searchTracksPage } from '@/api/jiosaavn';
import { fetchSuggestions } from '@/api/suggest';
import type { Track } from '@/api/types';
import {
  getYouTubeStats,
  searchYouTubePaged,
  type YouTubeSearchCursor,
  type YouTubeStats,
} from '@/api/youtube';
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
import { createDeduper } from '@/utils/track-text';
import { rankYouTubeRows } from '@/utils/youtube-rank';

export type SearchStatus = 'idle' | 'loading' | 'success' | 'error';
export type SearchSource = 'combine' | 'jiosaavn' | 'youtube';

/**
 * Suggestions are the only thing typing triggers. They appear once he stops
 * (this pause) and below 2 characters the endpoint is all noise.
 */
const SUGGEST_DEBOUNCE_MS = 250;
const SUGGEST_MIN_CHARS = 2;

/** Rows fetched per source by the initial search. */
const PAGE_SIZE = 40;
/** Ceiling for the scroll list — "load more" stops here on every source. */
const MAX_RESULTS = 200;
/** Page pairs tried in one load-more when an entire batch is duplicate rows. */
const LOAD_MORE_ATTEMPTS = 2;

type JiosaavnPageState = {
  /** The query the next page must repeat — possibly a recovery-relaxed string. */
  query: string;
  nextPage: number;
  total: number | null;
  hasMore: boolean;
  /** Ranked rows from pages 1–2 beyond the visible first page. */
  buffer: Track[];
};

type YouTubePageState = {
  cursor: YouTubeSearchCursor | null;
};

type SearchPageState = {
  jiosaavn: JiosaavnPageState | null;
  youtube: YouTubePageState | null;
};

export type SearchOutcome = {
  query: string;
  source: SearchSource;
  tracks: Track[];
  error: string | null;
  /** Where the next "load more" starts; null for an empty or failed result. */
  page: SearchPageState | null;
  /** True once load-more extended the list — the stats pass must not re-rank. */
  appended?: boolean;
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

  const jiosaavnFetch = fetchWithRecovery(
    query,
    (q) => searchTracksPage(q, 1),
    (batch) => batch.tracks.length === 0,
  );
  const youtubeFetch = fetchWithRecovery(
    query,
    (q) => searchYouTubePaged(q, undefined, PAGE_SIZE),
    (batch) => batch.tracks.length === 0,
  );

  if (source === 'jiosaavn') {
    const { value, query: used } = await jiosaavnFetch;
    const ranked = rankJiosaavnRows(value.tracks, used, pref);
    return {
      query,
      source,
      error: null,
      tracks: ranked.slice(0, PAGE_SIZE),
      page: {
        jiosaavn: {
          query: used,
          nextPage: 2,
          total: value.total,
          hasMore: value.hasMore,
          buffer: ranked.slice(PAGE_SIZE),
        },
        youtube: null,
      },
    };
  }

  if (source === 'youtube') {
    const { value } = await youtubeFetch;
    return {
      query,
      source,
      error: null,
      tracks: value.tracks,
      page: { jiosaavn: null, youtube: { cursor: value.next } },
    };
  }

  const [jiosaavnResult, youtubeResult] = await Promise.allSettled([
    jiosaavnFetch,
    youtubeFetch,
  ]);

  const jiosaavn = jiosaavnResult.status === 'fulfilled' ? jiosaavnResult.value : null;
  const youtube = youtubeResult.status === 'fulfilled' ? youtubeResult.value : null;
  const jiosaavnRows = jiosaavn?.value.tracks ?? [];
  const youtubeRows = youtube?.value.tracks ?? [];

  if (jiosaavnRows.length === 0 && youtubeRows.length === 0) {
    if (jiosaavnResult.status === 'rejected' || youtubeResult.status === 'rejected') {
      const failure =
        jiosaavnResult.status === 'rejected'
          ? jiosaavnResult.reason
          : youtubeResult.status === 'rejected'
            ? (youtubeResult as PromiseRejectedResult).reason
            : null;
      throw failure instanceof Error ? failure : new Error('Search failed.');
    }
    return {
      query,
      source,
      tracks: [],
      error: null,
      page: { jiosaavn: null, youtube: null },
    };
  }

  const rankedJiosaavn = jiosaavn
    ? rankJiosaavnRows(jiosaavn.value.tracks, jiosaavn.query, pref)
    : [];

  return {
    query,
    source,
    error: null,
    tracks: alternate(rankedJiosaavn.slice(0, PAGE_SIZE), youtubeRows),
    page: {
      jiosaavn: jiosaavn
        ? {
            query: jiosaavn.query,
            nextPage: 2,
            total: jiosaavn.value.total,
            hasMore: jiosaavn.value.hasMore,
            buffer: rankedJiosaavn.slice(PAGE_SIZE),
          }
        : null,
      youtube: youtube ? { cursor: youtube.value.next } : null,
    },
  };
}

/** Any source still has a cursor/buffer and the list is under the ceiling. */
function hasMorePages(page: SearchPageState | null, count: number): boolean {
  if (!page || count >= MAX_RESULTS) return false;
  const { jiosaavn, youtube } = page;
  return Boolean(
    (jiosaavn && (jiosaavn.buffer.length > 0 || jiosaavn.hasMore)) ||
      (youtube && youtube.cursor !== null),
  );
}

/**
 * Next JioSaavn batch for a load-more. The initial pair usually holds more
 * unique rows than the 40 on screen, so its tail is spent first; only after
 * that do we ask for the next pair. A pair can be entirely duplicates of rows
 * already shown (the catalog overlaps its pages), so up to two pairs are tried
 * before the caller decides the list has ended.
 */
async function extendJiosaavn(
  state: JiosaavnPageState | null,
  pref: string,
): Promise<{ tracks: Track[]; state: JiosaavnPageState | null }> {
  if (!state) return { tracks: [], state: null };

  if (state.buffer.length > 0) {
    return { tracks: state.buffer, state: { ...state, buffer: [] } };
  }
  if (!state.hasMore) return { tracks: [], state };

  let nextPage = state.nextPage;
  let total = state.total;
  // Annotated: the null-guard above narrows state.hasMore to literal `true`,
  // which would reject batch.hasMore's plain boolean here.
  let hasMore: boolean = state.hasMore;

  for (let attempt = 0; attempt < LOAD_MORE_ATTEMPTS; attempt += 1) {
    const batch = await searchTracksPage(state.query, nextPage);
    total = batch.total ?? total;
    hasMore = batch.hasMore;
    nextPage += 1;

    const ranked = rankJiosaavnRows(batch.tracks, state.query, pref);
    if (ranked.length > 0) {
      return {
        tracks: ranked,
        state: { query: state.query, nextPage, total, hasMore, buffer: [] },
      };
    }
    if (!hasMore) break;
  }

  return {
    tracks: [],
    state: { query: state.query, nextPage, total, hasMore, buffer: [] },
  };
}

async function extendYouTube(
  query: string,
  state: YouTubePageState | null,
): Promise<{ tracks: Track[]; state: YouTubePageState | null }> {
  if (!state?.cursor) return { tracks: [], state };
  const batch = await searchYouTubePaged(query, state.cursor, PAGE_SIZE);
  return { tracks: batch.tracks, state: { cursor: batch.next } };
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
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const seqRef = useRef(0);
  const rankedRef = useRef<SearchOutcome | null>(null);
  const loadingMoreRef = useRef(false);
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
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setMoreError(null);
      setHasMore(false);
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
        setHasMore(hasMorePages(result.page, result.tracks.length));
      })
      .catch((err: unknown) => {
        if (seq !== seqRef.current) return;
        setOutcome({
          query: submitted,
          source,
          tracks: [],
          error: err instanceof Error ? err.message : 'Search failed.',
          page: null,
        });
        setHasMore(false);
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
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setMoreError(null);
      setHasMore(false);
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
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setMoreError(null);
    setHasMore(false);
    setOutcome(null);
    setRetryToken((token) => token + 1);
  }, [submitted]);

  /**
   * Source switches re-run the search from page 1; reset the pagination
   * controls in the same act so a "load more" begun under the old source
   * cannot append into the new list.
   */
  const changeSource = useCallback((next: SearchSource) => {
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setMoreError(null);
    setHasMore(false);
    setSource(next);
  }, []);

  /**
   * Appends the next batch from every source the outcome still has a cursor
   * for. Rows are never re-ranked or reordered: each batch is ranked on its
   * own, known ids and known title/artist pairs are dropped, and the tail is
   * appended. A batch of pure duplicates triggers another page pair inside
   * `extendJiosaavn`; two empty pairs end the list rather than looping.
   */
  const loadMore = useCallback(async () => {
    const current = outcome;
    if (!current || current.error || !current.page) return;
    if (!hasMorePages(current.page, current.tracks.length)) return;
    if (loadingMoreRef.current) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    setMoreError(null);
    const seq = seqRef.current;
    const pref = languageFromQuery(current.query) ?? languageLabel(getLanguage());

    try {
      const [jiosaavn, youtube] = await Promise.all([
        extendJiosaavn(current.page.jiosaavn, pref),
        extendYouTube(current.query, current.page.youtube),
      ]);
      if (seq !== seqRef.current) return;

      const seen = new Set(current.tracks.map((track) => track.id));
      const freshJiosaavn = jiosaavn.tracks.filter((track) => !seen.has(track.id));
      const freshYouTube = youtube.tracks.filter((track) => !seen.has(track.id));
      const fresh =
        current.source === 'jiosaavn'
          ? freshJiosaavn
          : current.source === 'youtube'
            ? freshYouTube
            : alternate(freshJiosaavn, freshYouTube);

      // Seeded with the visible rows so a known recording cannot return under
      // a new id; existing rows themselves are never filtered or re-sorted.
      const deduper = createDeduper();
      for (const track of current.tracks) deduper.accept(track);
      const appended = fresh.filter((track) => deduper.accept(track));

      const capped = current.tracks.length + appended.length > MAX_RESULTS;
      const merged = [...current.tracks, ...appended];
      const tracks = capped ? merged.slice(0, MAX_RESULTS) : merged;

      const page: SearchPageState = { jiosaavn: jiosaavn.state, youtube: youtube.state };
      const next: SearchOutcome = { ...current, tracks, page, appended: true };
      // Claim the outcome before React renders it so an in-flight stats pass
      // started from the initial page can't overwrite the extended list.
      rankedRef.current = next;
      setOutcome(next);
      setHasMore(appended.length > 0 && !capped && hasMorePages(page, tracks.length));
    } catch (err) {
      if (seq !== seqRef.current) return;
      setMoreError(err instanceof Error ? err.message : 'Could not load more results.');
    } finally {
      loadingMoreRef.current = false;
      if (seq === seqRef.current) setLoadingMore(false);
    }
  }, [outcome]);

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
    if (!settled || !outcome || outcome.error !== null || outcome.appended) return;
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
    setSource: changeSource,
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
    loadMore,
    loadingMore,
    hasMore,
    moreError,
  };
}
