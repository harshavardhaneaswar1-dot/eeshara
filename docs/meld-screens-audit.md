# Meld × Eeshara — Discovery & Library Screen Audit

**Scope.** Read-only audit of Meld (Metrolist), Android/Compose YouTube Music client, package `com.metrolist.music`. Screens root: `app/src/main/kotlin/com/metrolist/music/ui/screens/`. Snapshot at `C:\Users\harsha\AppData\Local\Temp\opencode\meld`. Target: Eeshara (Expo SDK 57, `E:\music`, tabs Home / Search / Chat / Files / Library). No device testing, no runtime measurements; effort estimates are for Eeshara.

**Labels.** `IMPLEMENT NOW` = UI or component-local state on data Eeshara already has. `NEEDS STATE/API` = new persisted store, derived index, endpoint, or native capability. `NOT APPLICABLE` = depends on a Meld-only service or platform. Effort: S < 1 day, M 1–3 days, L > 3 days.

**Verdict.** Meld's advantage is not any single screen — it is the consistency of the layer under the content: a chips row filters the whole surface, `SortHeader` is explicit about field and direction, grid/list is a remembered preference, long-press becomes selection, and every list has distinct empty / no-results / error states. Eeshara already owns the visual language and several primitives (`home-tab.tsx` shelves, `TrackRow` menus, counted Library segments, kind-based synthetic playlists). The gaps are structural: no Songs/Albums panes, no selection mode, no custom-playlist editing, and the existing picks engine is orphaned. Those are the highest-leverage fixes.

Companion docs cover menu anatomy (`meld-components-ux-audit.md`), playback (`meld-player-audit.md`) and settings (`meld-settings-design-audit.md`); this report treats those as screen-level patterns.

---

## 1. Discovery

### 1.1 Home — `HomeScreen.kt`
**Shows.** A weighted personalized feed: context chips, Speed Dial (a paged 2-row grid of pinned shortcuts plus a randomize tile), Daily Discover carousel with a "because you listen to…" reason and lifetime play count, Quick Picks and Forgotten Favorites as 4-row horizontal snap grids, community playlist cards, and continuation paging.
**Beyond tap.** Chips filter the entire feed; Speed Dial pins/edits/randomizes; long-press opens card menus; section-level Play All; pull-to-refresh; section order is weighted/randomized.
**States.** Per-section shimmer, empty sections omitted, continuation spinner; a failed section renders its own error without taking down the rest of Home.
**Ideas.**
- Surface the orphaned `/playlist?kind=picks` route as Home's "Made for you" shelf, with a reason line ("Because you listen to X") and `Track.playCount`; `usePicks` already returns `seed`, `tracks`, `status`. — `NEEDS STATE/API`, M
- Add an 8-tile Speed Dial above History: pinned playlists/albums/artists, an edit mode, and a shuffle tile. — `NEEDS STATE/API`, M
- Add a Home chips row (All / Favourites / Downloads / language) that filters existing shelves, plus Play All on every shelf with songs. — `IMPLEMENT NOW`, S
- Randomize only discovery shelves; keep History, Downloads and Top 50 stable. — `IMPLEMENT NOW`, S

### 1.2 Browse — `BrowseScreen.kt`
**Shows.** A generic YouTube Music browse response as an adaptive grid of albums, playlists and artists.
**Beyond tap.** Long-press opens the type-specific menu; column density follows a saved preference.
**States.** Eight shimmer tiles while `items == null`; an empty result leaves shimmer tiles in place, with no empty or error copy.
**Ideas.**
- Make Eeshara's `CardListScreen` in `src/app/playlist.tsx` fully type-aware and reusable for any remote collection, with per-type routing and card menus. — `IMPLEMENT NOW`, S
- Persist 2-up vs 3-up density on card grids instead of hard-coding `numColumns={2}`. — `NEEDS STATE/API`, S
- Replace "empty result = shimmer forever" with a real empty state and retry. — `IMPLEMENT NOW`, S
- Add long-press quick actions to `MediaSquareCard` (play, queue, download, add to playlist). — `IMPLEMENT NOW`, S

### 1.3 YouTube Browse — `YouTubeBrowseScreen.kt`
**Shows.** Any arbitrary YT Music browse page, flattened into one adaptive grid of mixed items.
**Beyond tap.** A song tap starts a radio queue; album/artist/playlist/podcast/episode each route differently; long-press opens the matching menu.
**States.** Shimmer only; unsupported types still render and become dead taps.
**Ideas.**
- Add an explicit "Start radio" row action in Eeshara; search currently calls `playTrack(..., { withRecommendations: false })`, so radio is unreachable. — `NEEDS STATE/API`, M
- Add one generic remote-collection route with per-type routing instead of overloading `/playlist`. — `IMPLEMENT NOW`, M
- Drop podcast and episode entries at the parser/render boundary; Eeshara has no player surface for them. — `IMPLEMENT NOW`, S
- Promote the `TrackRow` kebab menu to long-press so the row regains its 64 px width. — `IMPLEMENT NOW`, S

### 1.4 Moods & Genres — `MoodAndGenresScreen.kt`
**Shows.** Sectioned mood/genre tiles, two columns portrait and three landscape; each tile opens a YouTube browse page.
**Beyond tap.** None — tap-only tiles, no long-press.
**States.** Eight-row list shimmer; no empty or error state.
**Ideas.**
- Give Eeshara a full "Moods & genres" screen built from `useMoodPlaylists`, grouped into 2-up tile sections, reachable from Home's mood shelf and Search idle. — `IMPLEMENT NOW`, M
- Add a per-group "See all" once a language has more cards than fit one screen. — `IMPLEMENT NOW`, S
- Mirror the tile grid in the skeleton (not list rows) and add an error retry block. — `IMPLEMENT NOW`, S
- Keep link-less mood cards inert but visibly "Coming soon" instead of silently no-oping (the current `openMood` path). — `IMPLEMENT NOW`, S

### 1.5 New Releases — `NewReleaseScreen.kt`
**Shows.** Adaptive album grid with three tabs: For You / Following (count) / Discover (count).
**Beyond tap.** Chip tabs; long-press album menu.
**States.** Shimmer tiles while loading; no empty copy and no pull-to-refresh.
**Ideas.**
- Add a "New releases" shelf backed by a JioSaavn new-release feed (not exposed in `src/api/jiosaavn.ts` today). — `NEEDS STATE/API`, L
- Reuse the counted-chip pattern for Home feed filters (e.g. "Downloads 12"). — `IMPLEMENT NOW`, S
- Add pull-to-refresh and a "You're all caught up" empty state. — `IMPLEMENT NOW`, S
- Long-press an album card to download/save/queue without opening it. — `NEEDS STATE/API`, S

### 1.6 Charts — `ChartsScreen.kt`
**Shows.** Per-chart sections; each is a 4-row `LazyHorizontalGrid` at ~47.5% viewport width with snap paging; "Top music videos" gets its own `LazyRow`; `NavigationTitle` carries Play All.
**Beyond tap.** Snap paging, long-press song menu, Play All.
**States.** Loading shimmer; empty sections skipped; no dedicated error surface.
**Ideas.**
- Rebuild Eeshara `/charts` as chart sections of ranked rows in 4-row horizontal grids, not a flat 2-column card grid. — `NEEDS STATE/API`, L (needs chart-detail sections beyond `ChartRef`)
- Add rank numbers and the Jio/YT source badge to chart rows; Eeshara already knows both. — `IMPLEMENT NOW`, S
- Add section Play All and "See all" only when the section has songs. — `IMPLEMENT NOW`, S
- Add the "Top music videos" row if YouTube video entries remain queue-safe. — `NEEDS STATE/API`, M

---

## 2. Search

### 2.1 Search shell + online search — `SearchScreen.kt`, `OnlineSearchScreen.kt`
**Shows.** One field, a source toggle (Online/Local), a parsed-link card at the top, history rows with delete/fill, debounced suggestions, filter chips (All, Songs, Videos, Albums, Artists, Community playlists, Featured playlists, Podcasts, Episodes, Profiles), and a mic.
**Beyond tap.** Source toggle swaps the whole body; chips filter results; history rows delete or fill; a pasted URL jumps straight to the entity; voice search.
**States.** Idle shows history/suggestions; loading; no results; error.
**Ideas.**
- Add result-type chips under Eeshara's source pills (Songs / Albums / Artists / Playlists) instead of only Combine/JioSaavn/YouTube. — `NEEDS STATE/API`, M (artist search is missing)
- Detect a pasted JioSaavn/YouTube link and show an "Open link" preview card; `resolvePlaylistLink` already exists in `src/api/playlist-link.ts`. — `NEEDS STATE/API`, S
- When a query returns nothing, offer "Search in Library" with the same text. — `IMPLEMENT NOW`, S
- Add a "pause search history" setting and keep the existing per-row delete. — `IMPLEMENT NOW`, S

### 2.2 Local search — `LocalSearchScreen.kt`
**Shows.** Library-only search with chips All/Songs/Albums/Artists/Playlists, grouped results, a count, and queue-searched-songs.
**Beyond tap.** Chips, per-item menus, queue-all.
**States.** No-results placeholder.
**Ideas.**
- Replace Eeshara's per-pane searches with one library-wide search and type chips, reusing the same derived index as the Library panes. — `NEEDS STATE/API`, M
- Put result counts inside the chips ("Songs 24"). — `IMPLEMENT NOW`, S
- Add "Queue these results" as one action. — `IMPLEMENT NOW`, S

### 2.3 Online search results — `OnlineSearchResult.kt`
**Shows.** Either a mixed summary or a single filtered list with per-type sections and "no results found" copy.
**Beyond tap.** Chips, item menus, continuation.
**States.** Per-section empty copy; loading overlay.
**Ideas.**
- Group Eeshara results by type with section headers when the query matches albums/artists, not just tracks. — `NEEDS STATE/API`, M
- Keep the selected filter sticky for the session. — `NEEDS STATE/API`, S
- Add per-section "See all" and a one-line empty reason. — `IMPLEMENT NOW`, S

---

## 3. Library

### 3.1 Library shell — `LibraryScreen.kt`
**Shows.** Chips Playlists / Songs / Albums / Artists / Podcasts / Local Files, defaulting to a blended "Library" mix; every pane has search, sort, grid/list, counts and a FAB.
**Beyond tap.** Chip toggles, count badges, persisted view mode, pane-specific FAB (shuffle, upload, create).
**States.** Per-pane empty and no-results; local-files permission gate; scanning spinner.
**Ideas.**
- Add Songs, Albums and Artists segments to `library-tab.tsx`; today it is only Playlists / Downloads / Favourites / History / Stats. — `NEEDS STATE/API`, L
- Add one search entry point that queries the active segment, retaining the query when segments change. — `IMPLEMENT NOW`, M
- Persist view mode and sort per segment. — `NEEDS STATE/API`, S
- Keep the active chip visible while the pane scrolls (sticky sub-header). — `IMPLEMENT NOW`, S

### 3.2 Library Songs — `LibrarySongsScreen.kt`
**Shows.** Filter chips Liked / Library / Uploaded / Downloaded; search; sort by create date / name / artist / play time; count; now-playing state; shuffle or upload FAB; draggable scrollbar.
**Beyond tap.** Filter and sort changes, search, menu, scoped shuffle.
**States.** Search-empty placeholder; no dedicated empty-filter copy.
**Ideas.**
- Build an "All songs" list from the deduped union of favourites, downloads, history and saved-playlist tracks, with Liked/Downloaded/Playlist sources as filters. — `NEEDS STATE/API`, L
- Add sort by album, duration and play count, persisted. — `NEEDS STATE/API`, S
- Add a scoped shuffle FAB that shuffles only the current filter. — `IMPLEMENT NOW`, S
- Split "nothing here yet" from "no matches" and offer Clear search. — `IMPLEMENT NOW`, S

### 3.3 Library Albums — `LibraryAlbumsScreen.kt`
**Shows.** Liked/Library/Downloaded chips, search, sort by name/artist/year/date, grid/list, count, album menu.
**Beyond tap.** Grid/list, sort, long-press menu.
**States.** Empty and no-search-result placeholders.
**Ideas.**
- Derive albums locally from `Track.album` + `Track.artist` + `Track.year` + artwork; no endpoint needed. — `NEEDS STATE/API`, M
- Group by year with sticky headers and a year jump strip. — `IMPLEMENT NOW`, M
- Persist grid/list. — `NEEDS STATE/API`, S
- Long-press an album card → play, queue, download all. — `IMPLEMENT NOW`, S

### 3.4 Library Artists — `LibraryArtistsScreen.kt`
**Shows.** Liked/Library/Downloaded chips, search, sort by name/date, grid/list, artist rows, menu.
**Beyond tap.** Grid/list, sort, long-press.
**States.** Empty and no-search-result placeholders.
**Ideas.**
- Derive an artist index by splitting `track.artist` on commas, with track counts; open `/artist?name=`. — `NEEDS STATE/API`, M
- Sort by play count using `usePlayStats().counts`. — `IMPLEMENT NOW`, S
- Add an alphabet fast-scroll rail. — `IMPLEMENT NOW`, M
- Long-press an artist to play their local tracks immediately. — `IMPLEMENT NOW`, S

### 3.5 Library Playlists — `LibraryPlaylistsScreen.kt`
**Shows.** Auto-playlists (Liked, Offline, My Top N, Cached, Uploaded, Spotify) pinned with user playlists; search; sort create date/name/count; grid/list; create FAB; sync.
**Beyond tap.** Create dialog, open, long-press menu, download, sync.
**States.** Search empty, no-results copy, create flow.
**Ideas.**
- Pin four auto-playlists at the top of Eeshara's Playlists pane: Liked Songs, Downloads, Your Top 50, Recently Played. — `IMPLEMENT NOW`, S
- Move "New playlist" to a persistent FAB; the current quick-action card scrolls away. — `IMPLEMENT NOW`, S
- Give playlist rows a real overflow (Play, Shuffle, Rename, Share, Delete); Eeshara only has Open/Remove. — `IMPLEMENT NOW`, S
- Add sort by name/count/date and persisted grid/list. — `NEEDS STATE/API`, M

### 3.6 Library Mix — `LibraryMixScreen.kt`
**Shows.** A blended, searchable, sortable library feed of songs/albums/artists/playlists with the same chips and view modes.
**Beyond tap.** Filtering, search, sort, menus.
**States.** No-results and empty placeholders per group.
**Ideas.**
- Add a "Mix" segment that merges recent likes, downloads, history and playlist additions into one dated feed. — `NEEDS STATE/API`, M
- Add sticky group headers with counts. — `IMPLEMENT NOW`, S
- Add an "On this device" filter for offline mode. — `IMPLEMENT NOW`, S
- Hide empty groups rather than rendering headers with nothing under them. — `IMPLEMENT NOW`, S

### 3.7 Library Podcasts — `LibraryPodcastsScreen.kt`
**Shows.** Podcast library with chips, sort, grid/list, episode progress and a shuffle FAB scoped to downloaded episodes.
**Beyond tap.** Chips, sort, per-episode menus, shuffle.
**States.** Empty library, downloaded-only filter, per-episode progress.
**Ideas.**
- `NOT APPLICABLE` — Eeshara has no podcast source or episode model; YouTube episodes are already dropped at parse time.
- `NOT APPLICABLE` — episode progress/resume and podcast folders would be dead UI.
- If podcasts ever land, copy the "shuffle downloaded only" scope rule. — `NOT APPLICABLE`

### 3.8 Local Files — `library/local/LocalFilesScreen.kt`
**Shows.** Runtime media-permission gate, local audio scan, sort header, list, scanning spinner and shuffle FAB.
**Beyond tap.** Grant permission, rescan, sort, menu.
**States.** Permission required, scanning, empty library.
**Ideas.**
- Import local audio through `expo-document-picker` + `expo-file-system` and persist a local-track store; Expo has no MediaStore scanner. — `NEEDS STATE/API`, L
- Show a single permission/empty explainer with one CTA and a scan progress row. — `IMPLEMENT NOW`, S (only if local import ships)
- Keep local files out of the global "All songs" list until imported deliberately. — `NEEDS STATE/API`, S
- `NOT APPLICABLE` — automatic MediaStore scan and the Android `READ_MEDIA_AUDIO` permission flow.

### 3.9 Spotify Folder — `library/SpotifyFolderScreen.kt`
**Shows.** A faithful Spotify library tree: folders, root playlists, breadcrumb navigation, grid/list.
**Beyond tap.** Open folder, open playlist, view toggle.
**States.** Empty folder, login-required fallback.
**Ideas.**
- `NOT APPLICABLE` — no Spotify auth or Spotify library in Eeshara.
- `NOT APPLICABLE` — folder hierarchy adds real complexity for zero current sources.
- If Spotify is ever added, preserve the folder-root rule (only root playlists at the top level). — `NOT APPLICABLE`

---

## 4. Collections

### 4.1 Album — `AlbumScreen.kt`, `album/SpotifyAlbumScreen.kt`
**Shows.** Cover/title/artist/year/track-count hero; Play, Shuffle, download and overflow; numbered track list; per-track menus.
**Beyond tap.** Play all, shuffle, download all, long-press track menu; the Spotify variant swaps sources.
**States.** Shimmer header plus rows; error/empty; unavailable tracks.
**Ideas.**
- Add a track-number column, disc grouping and total duration to Eeshara's album-via-`/playlist?albumId=`. — `IMPLEMENT NOW`, S
- Show year and track count in the hero; both exist on `Track`. — `IMPLEMENT NOW`, S
- Add "Download album" with aggregate state ("3 of 10 offline"). — `NEEDS STATE/API`, M
- Add "More by {artist}" using the artist page. — `NEEDS STATE/API`, M

### 4.2 Artist — `ArtistScreen.kt`, `ArtistSongsScreen.kt`, `ArtistAlbumsScreen.kt`, `ArtistItemsScreen.kt`
**Shows.** Hero (image/name/subscribers), action row (Play/Shuffle/Subscribe), sections for top songs, albums, singles, videos, featured playlists and related artists; each "See all" opens a dedicated list/grid.
**Beyond tap.** Shuffle, subscribe, section navigation, long-press menus, copy link.
**States.** Shimmer rows/grids; section-level empty; error retry.
**Ideas.**
- Restructure Eeshara's artist page (currently one infinite song search) into Top songs (5) + Albums + Related artists + "See all". — `NEEDS STATE/API`, L
- Add Play/Shuffle hero actions; the catalog is already in memory once loaded. — `IMPLEMENT NOW`, S
- Show `N songs · JioSaavn` (already computed) and keep a "loading more" footer. — `IMPLEMENT NOW`, S
- Add Follow/Favourite artist as a persisted local list. — `NEEDS STATE/API`, M

### 4.3 Online Playlist — `playlist/OnlinePlaylistScreen.kt`
**Shows.** Cover/title/author/meta; Play, Shuffle, download, overflow; track list; selection mode; in-playlist search; download-state aggregation.
**Beyond tap.** Play all/shuffle, download all, long-press multi-select, bulk menu, filter.
**States.** Loading shimmer, error retry, empty, unavailable tracks.
**Ideas.**
- Add an in-playlist search filter for long YouTube lists; Eeshara loads up to 2,000 tracks with no way to find one. — `IMPLEMENT NOW`, S
- Add an explicit Save to Library action with `isSaved` state; adding the link is currently buried in Library. — `NEEDS STATE/API`, S
- Add Download all with a queue and aggregate progress. — `NEEDS STATE/API`, M
- Add selection mode for bulk queue/add-to-playlist. — `IMPLEMENT NOW`, M

### 4.4 Local Playlist — `playlist/LocalPlaylistScreen.kt`
**Shows.** Editable custom playlist: hero, search, custom sort that reveals drag handles, optional swipe-to-remove, undo snackbar, multi-select and download actions.
**Beyond tap.** Drag reorder (`sh.calvin.reorderable`), swipe remove with undo, long-press selection with anchor, bulk remove/download.
**States.** Empty playlist, no-search-result, remove confirmation.
**Ideas.**
- Add `reorderTracks` / `setTracks` to `src/state/playlists.tsx` and wire a draggable list with haptics. — `NEEDS STATE/API`, M
- Add swipe-to-remove with an undo snackbar that restores the original index. — `NEEDS STATE/API`, M
- Add "search in playlist" for playlists over ~30 songs. — `IMPLEMENT NOW`, S
- Add multi-select with anchor range and bulk remove. — `IMPLEMENT NOW`, M

### 4.5 Auto / Top / Cache playlists — `playlist/AutoPlaylistScreen.kt`, `TopPlaylistScreen.kt`, `CachePlaylistScreen.kt`
**Shows.** Synthetic local collections with a shared header/actions: Liked, Downloaded, Cached, Top N, Uploaded; multi-select, download aggregation, top-size setting.
**Beyond tap.** Play/shuffle, bulk selection, download, top-size change.
**States.** Empty collection, per-size top list, download progress.
**Ideas.**
- Keep Eeshara's `/playlist?kind=` consolidation and add `recent` and `ondevice` kinds. — `IMPLEMENT NOW`, S
- Add a Top N size selector (25/50/100) and persist it. — `NEEDS STATE/API`, S
- Add Play/Shuffle to every synthetic list, including Downloads. — `IMPLEMENT NOW`, S
- `NOT APPLICABLE` — a browsable "cached" music playlist; Eeshara's image cache is not audio.

### 4.6 Wrapped — `wrapped/WrappedScreen.kt`
**Shows.** A vertical pager story: intro, totals, top song/artist, top 5s, minutes tease/reveal, albums, playlists, conclusion; animated backgrounds; per-page audio with mute; close/skip.
**Beyond tap.** Vertical swipe, mute, close; per-page reveal timing.
**States.** Requires a minimum data threshold; empty gate.
**Ideas.**
- Ship a monthly "Your Recap" story from `play-stats` (6–8 pages, vertical pager) with the existing count-up vocabulary. — `NEEDS STATE/API`, L (needs time-series plays)
- Add progress segments and a skip control; reuse `FadeInDown`. — `IMPLEMENT NOW`, S
- Add a shareable summary image via `react-native-view-shot` + `expo-sharing`. — `NEEDS STATE/API`, M
- `NOT APPLICABLE` — licensed per-page audio narration and seasonal soundtrack.

---

## 5. History & Stats

### 5.1 History — `HistoryScreen.kt`
**Shows.** Local/Remote chips; sticky date headers for remote history; multi-select with checkboxes, select-all, shuffle and delete; floating shuffle.
**Beyond tap.** Long-press selection, select all, bulk actions, shuffle all, clear.
**States.** Empty; remote loading.
**Ideas.**
- Add sticky Today / Yesterday / date headers to Eeshara's flat HistoryPane. — `IMPLEMENT NOW`, S
- Add long-press multi-select with bulk queue/download/add-to-playlist/delete. — `IMPLEMENT NOW`, M
- Add a shuffle FAB scoped to history. — `IMPLEMENT NOW`, S
- Add undo after Clear history by keeping the last snapshot in memory. — `NEEDS STATE/API`, S

### 5.2 Stats — `StatsScreen.kt`
**Shows.** Period chips (1W/1M/3M/6M/1Y/All), most-played playlists, songs, artists and albums in horizontal grids, artist filtering, search and Play All.
**Beyond tap.** Period switch recomputes every ranking; selecting artists filters all sections; long-press menus.
**States.** Empty ranking; loading; login-only sections hidden.
**Ideas.**
- Add period chips to Eeshara; `play-stats.tsx` currently stores only a lifetime count + `lastPlayedAt`. — `NEEDS STATE/API`, L
- Add a Top albums ranking by grouping plays on `track.album` + artist. — `NEEDS STATE/API`, M
- Add artist filter chips that scope the rankings. — `NEEDS STATE/API`, M
- Add Play All and rank numbers to the Top 50 / stats lists. — `IMPLEMENT NOW`, S

---

## 6. Cross-screen patterns worth copying

1. **Chips are a surface-wide filter, not decoration.** Home, New Releases, History, Stats and every library pane use one horizontally scrolling `ChipsRow` at the top; the whole body reacts. Counts go inside the chip where useful.
2. **`SortHeader` states field and direction.** Name, date, artist, year, count, length, play time — persisted per screen.
3. **Grid/list is a first-class preference.** Separate keys for albums, playlists and mixes; never reset on navigation.
4. **Long-press is the secondary-action gateway.** Context menu on cards; in lists it converts to multi-select with checkboxes, select-all and a bulk bar.
5. **FABs are scoped.** Shuffle for the current filtered list, upload only on Uploaded, create only on Playlists, mic only on Search; `HideOnScrollFAB` keeps them out of content.
6. **Shimmer geometry mirrors the final layout.** Rows for lists, tiles for grids, a header placeholder where a hero will land.
7. **Empty, no-results and error are three different states.** Empty teaches, no-results offers a way out, error offers retry.
8. **Remote surfaces refresh; local surfaces do not.** Meld deliberately omits pull-to-refresh where it would be a no-op; Eeshara's `canRefresh` already follows this.
9. **Sticky section/date headers** carry context in long feeds.
10. **Download state is aggregate and visible** in headers ("3 songs · 1 downloading"), not buried per row.
11. **Auto-playlists are synthetic routes** sharing one screen implementation.
12. **`NavigationTitle` only shows Play All when the section has songs** — no dead controls.
13. **Section-level Play All / See all** is the standard escape hatch from a shelf.
14. **Speed Dial plus weighted section order** makes Home feel alive without a server recommendation engine.
15. **Wrapped is a story, not a dashboard:** one number per page, vertical paging, progress.

**Where Eeshara already matches Meld.** `home-tab.tsx` has section See all, skeletons, per-section empty/error blocks, offline notice, pull-to-refresh, staggered entrance and a windowed FlatList. `track-row.tsx` renders the menu as a sibling of the row. `library-tab.tsx` has counted segment chips and distinct empty states. `playlist.tsx` has kind-based synthetic lists, refresh only where meaningful, and in-hero Play/Shuffle. These should be treated as settled patterns, not reworked.

---

## 7. Ranked recommendations (top 15)

| # | Recommendation | Where | Effort | Needs |
|---|---|---|---|---|
| 1 | Add Songs / Albums / Artists panes with a deduped local index | `src/components/library/library-tab.tsx` | L | State (derived index) |
| 2 | Multi-select: long-press → checkbox → bulk queue/download/playlist/remove | `track-row.tsx`, all library/playlist lists | M | IMPLEMENT NOW (component state) |
| 3 | Custom playlist editing: drag reorder, swipe-remove + undo, in-list search | `src/state/playlists.tsx`, `src/app/playlist.tsx` | L | State (order + undo snapshot) |
| 4 | Surface "Made for you" picks on Home with reason + play count | `home-tab.tsx`, `use-picks.ts` | M | State (existing hooks) |
| 5 | Speed Dial pinned shortcuts + edit mode | `home-tab.tsx` | M | State (AsyncStorage pins) |
| 6 | Search type filters + pasted-link preview | `search-tab.tsx`, `playlist-link.ts` | L | API (artist search), state |
| 7 | Library-wide search, sort menus, persisted grid/list | `library-tab.tsx` | M | State (prefs) + IMPLEMENT NOW |
| 8 | History day sections, shuffle FAB, clear with undo | `library-tab.tsx` HistoryPane | S/M | IMPLEMENT NOW + undo state |
| 9 | Stats period chips + Top albums | `play-stats.tsx`, `stats.tsx` | L | State (time-series) |
| 10 | Charts as ranked 4-row snap sections with Play All | `src/app/charts.tsx`, `jiosaavn.ts` | L | API (chart detail sections) |
| 11 | Album screen: track numbers, year/count, bulk download, More by artist | `src/app/playlist.tsx` | M | State/API (album detail) |
| 12 | Artist page: top songs + albums + related, Play/Shuffle | `src/app/artist.tsx`, `jiosaavn.ts` | L | API (artist albums/related) |
| 13 | Remote playlist: in-list search, Save, Download all | `src/app/playlist.tsx` | M | State/API |
| 14 | Pin auto-playlists and add a create FAB in Library | `library-tab.tsx` | S | IMPLEMENT NOW |
| 15 | Empty/loading/error audit; remove dead controls and no-op refresh | all surfaces | S/M | IMPLEMENT NOW |

**If only three ship:** #1 (Songs/Albums makes the Library feel complete), #2 (selection makes long lists usable), #4 (picks makes Home feel personal). All three reuse existing data; only #1 needs a new derived store.

---

## 8. Meld features that do not fit Eeshara

| Meld feature | Evidence | Why not |
|---|---|---|
| Spotify login, folders, Spotify album/playlist/liked routes | `SpotifyLoginScreen.kt`, `library/SpotifyFolderScreen.kt`, `album/SpotifyAlbumScreen.kt` | No Spotify auth or API in Eeshara; large surface for a second catalog. |
| Qobuz / lossless source switching | Meld source settings | Eeshara's player and `Track` union are JioSaavn/YouTube only. |
| Upload songs / "Uploaded" library filter | `LibrarySongsScreen.kt` upload FAB | Requires a YouTube account upload; Eeshara has no auth. |
| Podcasts and episodes | `LibraryPodcastsScreen.kt`, `podcast/OnlinePodcastScreen.kt` | No podcast source; YouTube episodes already dropped at parse. |
| Listen Together / jam sessions | `ListenTogetherScreen.kt` | Needs a realtime backend and host/guest session state. |
| Last.fm scrobbling, Discord RPC, account settings | `settings/integrations/*` | Out of scope for discovery/library; needs OAuth and background services. |
| Equalizer / audio effects | `equalizer/EqScreen.kt` | Playback is `expo-audio`; not a screen-design win. |
| Remote Google-account history | `HistoryScreen.kt` Remote chip | Eeshara has no login; local history is the whole product. |
| Wrapped audio narration and licensed soundtrack | `wrapped/WrappedAudioService.kt` | Rights plus an audio service; the visual story alone is portable. |
| Automatic MediaStore scan with `READ_MEDIA_AUDIO` | `library/local/LocalFilesScreen.kt` | Needs a native media scanner; Expo Go cannot do it. |
| Browsable "Cached" playlist | `playlist/CachePlaylistScreen.kt` | Eeshara's cache is images, not audio files. |
| Draggable scrollbar | `LibrarySongsScreen.kt`, `LocalFilesScreen.kt` | Android-only affordance; iOS uses the native indicator. Nice-to-have, not parity. |
| Community/featured YouTube playlists | `BrowseScreen.kt` community cards | JioSaavn does not expose them; YouTube parsing would be a new API surface. |

---

## Bottom line

Meld's lesson is repetition: the same chips, sort header, view toggle, long-press menu, selection bar, scoped FAB and state triad appear on every surface until they become the app's grammar. Eeshara has the grammar and the visuals; it is missing the library nouns. Complete the Library, make lists selectable, and surface the picks engine that already exists — then the discovery screens will feel as deep as Meld's without copying Meld's platform-specific surface area.
