# Eeshara update backlog

Merged from five parallel audits on 2026-11-07.

| Source | Report | Focus |
|---|---|---|
| Meld discovery screens | `docs/meld-screens-audit.md` | Home, Search, Library, Charts, collections, History, Stats |
| Meld player | `docs/meld-player-audit.md` | Player, queue, lyrics, sleep timer, EQ, playback engine |
| Meld settings & design system | `docs/meld-settings-design-audit.md` | Settings IA, theme, integrations, navigation, UI kit |
| Meld interaction patterns | `docs/meld-components-ux-audit.md` | Menus, sheets, selection, dialogs, motion, haptics |
| Eeshara repo | `docs/eeshara-repo-audit.md` | Every route, state coverage, duplication, gaps, ranked backlog |

Tags: **NOW** = UI-only, no new persisted state · **STATE** = needs local state or a store helper · **API** = needs new network/data work · **PRODUCT** = a choice, not a refactor.

## Shipped this cycle

- Chat: typing dots, copy, error card with Retry, scroll-to-latest pill, recent-chat age labels.
- Chat history: search across titles/messages, date groups, previews and message counts; Rename, Duplicate, Share transcript and Delete in a per-row menu (`docs/chat-history-audit.md`).
- File viewer: skeleton, sticky table header, numeric alignment, horizontal-scroll cue, PDF progress, find-in-document, word/line stats, live announcements.
- File viewer password prompt: modal semantics, labelled field, live error, explicit Cancel/Unlock.
- Settings: shared `SettingsGroup` / `SettingsRow` primitives (`src/components/ui/settings-group.tsx`).
- OTA: production channel baked into APK config, `--environment` publish, in-app update centre.
- Artist: initial-load error now recovers with Retry.
- Stats / Library: distinct artist count instead of the capped ranked-list length.
- Memory: keyboard avoidance, live 500-character counter, newline-return composer.
- Setup: misleading two-dot progress indicator removed.
- Cache: consumer “Storage” copy plus an app-cache total.
- Search: offline vs no-results states, Retry preserves the query, shared `EmptyBlock`.
- Player: artist name opens `/artist`, one sleep-timer edit path, and a recoverable playback error card.
- Player: “More” sheet with Share track, Copy link (real links only), expandable details, mute and ±10% volume steps.
- Queue: one flat play order — played songs included, numbered from 1, no pinned/highlighted row, swipe-remove only for upcoming songs.
- Persona: Save gated until a successful read; rejected loads show a Retry empty state.
- Updates: consumer-first auto-check/download/restart flow, “How updates work” card, diagnostics collapsed under Technical details.
- Track menu: optional descriptions, section headers and danger tone; existing menus render unchanged.
- Playlist picker: already-added rows tinted and checked, duplicate taps warn inline, Recent/Name/Songs sort chips.
- Home: “Made for You” pick shelf with a reason caption, retry/empty states and a See-all route.
- Track rows and Home cards: animated playing indicator on the current song.
- Queue: swipe-to-remove with an Undo toast that restores the original slot; per-row menu with Play next, Go to artist/album and Remove.
- Lyrics: LRCLib timed sheets — active-line highlight, auto-scroll with user takeover, tap-to-seek, ±3 s offset stepper; plain sources show an explicit “timed lyrics aren’t available” note.
- Stats: Week / Month / All ranges with range-aware totals, top tracks and top artists, backed by a bounded play-event log.
- Player: playback-speed sheet (0.5×–2×, persisted) and a final-minute sleep fade-out before pausing.
- Storage: real per-category sizes with clear-in-place for cache, downloads, artwork and reloadable data.

---

## Tier 0 — fix dead ends and wrong information

| # | Item | Where | Effort | Why |
|---|---|---|---|---|
| 1 | Add Retry to the Artist initial error — **shipped** | `src/app/artist.tsx` | NOW | Only true dead-end error left |
| 2 | Surface Persona load failure, add Retry, disable Save until loaded — **gate + Retry shipped; store failure flag parked** | `src/app/persona.tsx` | NOW/STATE | Save can silently overwrite a stored persona |
| 3 | Count distinct artists on Stats and Library — **shipped** | `src/app/stats.tsx`, `library-tab.tsx` | NOW | Both screens show a capped list length as the artist count |
| 4 | Add `KeyboardAvoidingView` and a character counter to Memory — **shipped** | `src/app/memory.tsx` | NOW | Composer is covered by the keyboard; 500-char limit is invisible |
| 5 | Fix the two-dot indicator on Setup — **shipped** | `src/app/setup.tsx` | NOW | Says “Three quick things”, shows two dots |
| 6 | Move file password prompt onto `AnimatedSheet` with labels/focus — **labels/focus shipped** | `src/app/file-viewer.tsx` | NOW | Raw `Modal` is invisible to screen readers |
| 7 | Cache screen: consumer copy, total size, last cleared — **copy + total shipped** | `src/app/cache.tsx` | NOW | Reads like a developer console |
| 8 | Updates screen: hide dev-only rows, add changelog card — **consumer flow shipped; changelog card missing** | `src/app/updates.tsx` | NOW | Runtime/channel/GitHub internals dominate a consumer screen |
| 9 | Search: distinguish offline vs empty, add clear + retry, use `Chip` / `EmptyBlock` — **shipped** | `search-tab.tsx` | NOW | Most-used discovery surface with generic failures |
| 10 | Queue: undo toast for swipe removal, visible Remove, one dismiss gesture | `src/app/queue.tsx`, `queue-row.tsx`, `toast.tsx` | NOW/STATE | Destructive action has no recovery; gesture code is duplicated |
| 11 | Player: one sleep control, artist/album links — **shipped** | `src/app/player.tsx` | NOW | Two cancel paths; no way to jump to the artist |

## Tier 1 — highest-leverage UI-only upgrades

| # | Item | Where | Effort | Notes |
|---|---|---|---|---|
| 12 | Queue-row overflow menu: Play next, Add to queue, Go to artist/album, Remove | `queue/queue-row.tsx`, `track-menu-button.tsx` | NOW | Meld treats the queue as a full control surface |
| 13 | Player “More” sheet: Share, Copy link, Details, Volume, Sleep — **Share/Copy/Details/Volume shipped; Sleep stays in header** | `src/app/player.tsx` | NOW | Uses existing `setVolume` and share helpers |
| 14 | Player error card: reason, Retry, Copy diagnostics — **reason + Retry shipped** | `src/app/player.tsx` | NOW | Replaces a red artist line |
| 15 | Playing indicator + richer active row | `track-row.tsx`, `queue-row.tsx` | NOW | Three bars over artwork, liked/downloaded badges |
| 16 | Animated list add/remove/move | queue, playlist, library | NOW | Reanimated `LinearTransition`; queue already proves it |
| 17 | Long-press any track row opens its menu | `track-row.tsx` and list screens | NOW | Always keep the visible kebab as well |
| 18 | Full track action sheet: 3-up actions + grouped described rows — **metadata shipped; 3-up layout missing** | `track-menu-button.tsx` | NOW | Adds `description`, `section`, `tone` to menu options |
| 19 | Playlist picker: tint rows already containing the track, duplicate warning, sort chips — **shipped** | `playlist-picker-sheet.tsx` | NOW | `isTrackInPlaylist` exists |
| 20 | Collection row menus: Play, Shuffle, Share, Rename, Pin, Download, Delete | album/artist/playlist rows and cards | NOW | One shared `CollectionMenuButton` |
| 21 | Themed `ConfirmSheet` with verb labels and destructive variant | `src/components/ui/confirm-sheet.tsx` | NOW | Replace generic `confirm()` copy over time |
| 22 | Sort header + filter chips pattern | library, playlist, search results | NOW | Chip exists; persisted sort is STATE |
| 23 | Unify tab headers; extract one `AppHeader` | Home, Search, Library, Files, Assistant, Player, API keys | NOW | Five different top bars today |
| 24 | Adopt `Screen`, `Chip`, `Surface`, `AppText`, `IconButton` | all routes | NOW | UI kit is currently 1/6 adopted |
| 25 | Shared `ErrorState` / `EmptyState` with mandatory recovery | search, memory, artist | NOW | Keep bespoke player / queue / 404 states |
| 26 | Extract `SectionHeader`, `TrackCell`, `format` helpers | Home, Stats, Library, Files, Cache | NOW | Removes duplicated markup and number formats |
| 27 | Library Stats pane → shared `StatsSummary` | `library-tab.tsx`, `stats.tsx` | NOW | Same numbers, same animation, one component |
| 28 | Settings search over a static registry | `src/app/settings.tsx`, `constants/settings-index.ts` | NOW | Meld lacks it; easy win for a growing hub |
| 29 | Split the settings hub from the profile form into sub-routes | `src/app/settings/` | NOW | Hub stays short and scannable |
| 30 | `ToggleRow` with real switch semantics and disabled gating | `src/components/ui/toggle-row.tsx` | NOW | Needed by every future settings screen |
| 31 | Changelog + richer About (credits, licenses, build info) | `src/app/settings/about.tsx` | NOW | Static content |
| 32 | Library create-playlist FAB; pin auto-playlists | `library-tab.tsx` | NOW/STATE | Creating uses the existing flow; pinning needs saved prefs |
| 33 | Tab reselect → scroll to top | `(tabs)/_layout.tsx`, tab screens | NOW | Per-tab refs, no state store |
| 34 | Multi-select: long-press → checkbox → bulk queue/download/playlist/remove | `track-row.tsx`, library/playlist/queue lists | NOW | Screen-local selection; bulk verbs call existing store actions |
| 35 | History day sections + shuffle FAB + clear with undo | `library-tab.tsx` HistoryPane | NOW/STATE | Undo needs a snapshot |

## Tier 2 — needs local state or a small store helper

| # | Item | Where | Why it matters |
|---|---|---|---|
| 36 | Library Songs / Albums / Artists panes with a deduped local index | `library-tab.tsx`, new derived store | The largest missing noun in the app; discovery report's #1 |
| 37 | Surface “Made for you” picks on Home with reason + play count | `home-tab.tsx`, `use-picks.ts` | Makes Home personal without a recommender backend |
| 38 | Custom playlist editing: drag reorder, swipe-remove + undo, add-track search | `src/state/playlists.tsx`, `src/app/playlist.tsx` | Core playlist management is missing |
| 39 | Library-wide search, sort menus, persisted grid/list | `library-tab.tsx` | Every Meld library pane has these |
| 40 | Stats time ranges (week / month / all) + top-tracks list | `play-stats.tsx`, `stats.tsx` | “Stats” cannot answer “this week” |
| 41 | Sleep timer fade-out in the last 60 s + remember last duration | `sleep-timer-sheet.tsx`, player state | Meld's most-used playback nicety |
| 42 | Playback speed sheet 0.5–2.0× + active-speed chip | player + new sheet | `expo-audio` rate API |
| 43 | Queue multi-select with bulk remove / queue-near | `src/app/queue.tsx` | Long queues are hard to edit one row at a time |
| 44 | Queue jump-to-current + accessibility move actions | `src/app/queue.tsx` | Long queues are hard to navigate (flat full-order list now) |
| 45 | Undo infrastructure: `removeFromQueue` returns index + `insertAt` | player state + toast | Enables all destructive-undo patterns |
| 46 | Speed Dial pinned shortcuts + edit mode | `home-tab.tsx` | AsyncStorage pins; makes Home feel alive |
| 47 | Settings: persisted reduce-motion, text-size, accent / theme provider | tokens + settings | Real accessibility and personalisation |
| 48 | Storage screen: per-category sizes, stepped cache slider, clear-in-place | `src/app/settings/storage.tsx` | Downloads and cache are invisible today |
| 49 | Backup / restore / import with preview and versioned file | `src/app/settings/backup.tsx` | Export exists but cannot be restored |
| 50 | Player continuity: bubble → expanded sheet, chrome follows gesture | `player.tsx`, `now-playing-bubble.tsx`, `_layout.tsx` | Main motion discontinuity in the current shell |
| 51 | Deep links for player, queue, album, playlist | `app.json` linking / routes | Notifications and shared links land nowhere |
| 52 | Shared `useRemoteList` for Charts, Playlist, Home feeds | hooks + three screens | Removes ~400 lines and state drift |
| 53 | Search history item removal / recent-query editing | search state | Small but expected |

## Tier 3 — needs API or native work

| # | Item | Where | Notes |
|---|---|---|---|
| 54 | Artist page: top songs, albums, singles, related, follow | `artist.tsx`, `jiosaavn.ts` | Current page is a search-result list |
| 55 | Album detail: track numbers, year/count, bulk download, “More by artist” | `playlist.tsx`, API | Needs album detail data |
| 56 | Charts as ranked snap sections with Play All | `charts.tsx`, API | Current grid is flat; needs chart detail sections |
| 57 | Remote playlist: in-list search, Save, Download all | `playlist.tsx`, API/state | Three separate asks in one screen |
| 58 | Search type filters + pasted-link preview | `search-tab.tsx`, `playlist-link.ts` | Needs artist search and richer result types |
| 59 | Synced lyrics: active-line highlight, auto-scroll, tap-to-seek, offset | `lyrics.tsx`, `api/lyrics.ts` | Large; timed-lyrics source required |
| 60 | Auto-skip on repeated playback error, retry other source | player state + API | Turns a dead track into a recovery path |
| 61 | “Start radio” + similar-content queue tail | player state + recommendations | Uses the existing recommendation builder |
| 62 | Recognition / Listen Together / widgets / EQ / normalization | — | Native or server stacks; not worth it in Expo Go |

## Tier 4 — product decisions

| Item | Decision |
|---|---|
| Home shelf consolidation | Collapse 9–10 shelves into 4 sections; keep or remove Artists / Favourites / Saved |
| Library nouns | Add Songs / Albums / Artists panes vs keep the current 5 segments |
| Settings text size | Real preference with persistence, or drop the idea |
| Multi-select default | Whether long-press becomes the universal secondary-action gateway |

---

## Player feature checklist (Meld vs Eeshara)

| Feature | Eeshara |
|---|---|
| Queue reorder, swipe remove, clear confirm | Have |
| Sleep timer with presets | Have (no fade-out, does not remember duration) |
| Session restore, mini-player, progress | Have |
| Queue row actions / overflow | Missing |
| Queue multi-select, lock, totals, undo | Missing |
| Playback speed / pitch | Missing |
| Error recovery card | Have (reason + Retry; diagnostics copy still missing) |
| Volume / mute in player | Have (mute + 10% steps + meter; no slider) |
| Lyrics | Have unsynced; timed highlight missing |
| Equalizer / normalization / gapless / crossfade | Missing (native) |
| Listen Together / recognition / widgets / Android Auto | Missing (not applicable) |

## What not to copy

- Material ripple, tonal elevation, 48 dp icon buttons, dynamic wallpaper colour.
- Android widgets, Quick Settings tiles, Android Auto, launcher-icon switching.
- WebView/cookie logins for YouTube or Spotify; use OAuth + PKCE + secure storage.
- Meld's destructive player dismiss, duplicated sleep dialogs, default-on queue lock, 15-second hidden gestures.
- Immediate bulk delete without confirmation or undo; toasts for destructive/async errors.
- Replacing Eeshara's stronger a11y labels and swipe accessibility actions with Meld's simpler row.

## Suggested order

1. **Week 1 — trust:** Tier 0 items 1–11 (dead ends, wrong counts, keyboard, offline/error states, queue undo).
2. **Week 2 — control:** queue overflow, player More sheet, error card, playing indicator, long-press menus, confirm sheet.
3. **Week 3 — library:** Songs/Albums/Artists panes, multi-select, playlist editing, pick persistence.
4. **Week 4 — depth:** stats ranges, artist/album API sections, synced lyrics, storage/backup.

## Source notes

- Meld is Kotlin/Compose, cloned at `%TEMP%\opencode\meld` (444 Kotlin files, 60+ screens). Android-only patterns are called out in each report.
- Eeshara audit read all 24 routes, all tab components, all component folders, 11 hooks and the public interfaces of `state/` and `api/`.
- Full per-screen detail, code citations and the unedited top lists live in the five reports above.
