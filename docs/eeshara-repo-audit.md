# Eeshara — Full Repo Audit

**Date:** 2026-11-07
**Scope:** all route files under `src/app/`, every component directory (`home`, `search`, `library`, `queue`, `assistant`, `chat`, `files`, `tabs`, `ui`, `backdrops`), all hooks, the token/backdrop constants, and the public interfaces of `src/state/` and `src/api/`.
**Method:** read-only static audit. No source file was modified; no `tsc` or lint run. Current-state only — items already closed in `docs/redesign-todo.md` are not re-reported.
**Baseline:** 24 route files, ~10,765 lines; ~60 shared components; Expo SDK 57 / RN 0.86 / Expo Router 57 / Reanimated 4.5.1.

Effort tags: **QW** = quick win (≤1 day), **M** = medium (2–5 days), **L** = large (1–2 weeks or product decision).

---

## 0. Verdict

The redesign succeeded structurally: native five-tab navigation, a working player/queue, tokenised colour/spacing/type, code-drawn backdrops, and real loading/error/empty states on most screens. The remaining problems are **consistency and product depth**, not architecture:

1. The design-system UI kit is almost entirely unused. `Button` is imported by eight routes; `Screen`, `Chip`, `Surface`, `IconButton` and `AppText` are used by **zero** routes or shared components outside the kit itself. Screens still hand-roll `SafeAreaView` + `ScrollView`, `Text`, chip rows, cards and icon buttons.
2. Headers are inconsistent: four different tab headers, a hand-rolled header on Home, and hand-rolled headers on Player and API keys while eleven pushed routes use `ScreenHeader`.
3. Error recovery is uneven. Most screens have retry; `/artist` has no retry action and `/persona` has no read-failure state, while `/search` has a bespoke error treatment that cannot tell “offline” from “no results”.
4. Several high-value product affordances are missing: playlist reordering, queue jump-to-current/undo, lyrics copy/share/font size, stats time ranges, file find next/previous, and any appearance settings.
5. Accessibility has improved materially (roles, labels, live regions, radio groups, reduced motion, progressbar semantics), but small gaps remain in modals, colour-only status, drag handles, and keyboard avoidance.

---

## 1. Route inventory

| Route | File | Lines | Purpose | Shell / header | State coverage |
|---|---|---|---|---|---|
| `/` | `src/app/index.tsx` | 216 | Welcome + first-run gate | Hand-rolled, neon backdrop | prefs loading, reduced motion |
| `/setup` | `src/app/setup.tsx` | 406 | Name/language/region onboarding | Hand-rolled + KAV | saving, save error, validation |
| root | `src/app/_layout.tsx` | 285 | Fonts, prefs gate, providers, stack | Stack + global bubble | hydration, error boundary |
| tabs | `src/app/(tabs)/_layout.tsx` | 54 | Native five-destination bar | `NativeTabs` | static |
| `/home` | `src/app/(tabs)/home.tsx` | 159 | Home tab entry | `TabScreen`, custom greeting | delegated to `HomeTab` |
| `/search` | `src/app/(tabs)/search.tsx` | 5 | Search tab wrapper | `SearchTab` (compact header) | delegated |
| `/library` | `src/app/(tabs)/library.tsx` | 35 | Library tab entry | `TabScreen`, title + subtitle | delegated |
| `/files` | `src/app/(tabs)/files.tsx` | 33 | Files tab entry | `TabScreen`, title only | delegated |
| `/assistant` | `src/app/(tabs)/assistant.tsx` | 5 | Assistant tab wrapper | custom header in component | delegated |
| `/player` | `src/app/player.tsx` | 1715 | Full-screen player | Hand-rolled | no track, buffering, error |
| `/queue` | `src/app/queue.tsx` | 538 | Queue reorder/remove | Hand-rolled | empty, long list, played/current |
| `/lyrics` | `src/app/lyrics.tsx` | 184 | Lyrics for current track | `ScreenHeader` | loading/ready/empty/error/no-track |
| `/artist` | `src/app/artist.tsx` | 435 | Artist catalog | `ScreenHeader` | loading/ready/error/empty/pagination |
| `/playlist` | `src/app/playlist.tsx` | 923 | Playlist / album / chart list | `ScreenHeader` | loading/ready/error/empty/custom/downloads |
| `/charts` | `src/app/charts.tsx` | 258 | Top-charts grid | `ScreenHeader` | loading/ready/error/empty |
| `/stats` | `src/app/stats.tsx` | 366 | Listening stats | `ScreenHeader` | ready/empty |
| `/cache` | `src/app/cache.tsx` | 223 | Cache inspector | `ScreenHeader` | ready |
| `/file-viewer` | `src/app/file-viewer.tsx` | 1167 | Text/PDF/sheet viewer | `ScreenHeader` + actions | loading/ready/error/empty/password/PDF-unavailable |
| `/memory` | `src/app/memory.tsx` | 462 | Assistant memory notes | `ScreenHeader` | loading/error/empty/editing/saving |
| `/persona` | `src/app/persona.tsx` | 270 | Assistant name/brief | `ScreenHeader` | loading/saving |
| `/api-keys` | `src/app/api-keys.tsx` | 1693 | Provider keys + backup ring | Hand-rolled | testing/saved/unsaved/error/empty |
| `/settings` | `src/app/settings.tsx` | 722 | Profile, playback, data, about | `ScreenHeader` | loading, dirty, save error |
| `/updates` | `src/app/updates.tsx` | 535 | OTA update status | `ScreenHeader` | checking/available/downloading/error/disabled |
| `+not-found` | `src/app/+not-found.tsx` | 76 | 404 catch-all | Hand-rolled | static |

---

## 2. Cross-cutting findings

### C1. The UI kit is 1/6 adopted
`Button` is used in `index`, `setup`, `player`, `lyrics`, `artist`, `persona`, `stats`, `updates`. `Screen`, `Chip`, `Surface`, `IconButton` and `AppText` have **no consumers** outside `components/ui`. Consequences:
- 20 route files still hand-roll `SafeAreaView` + background + `ScrollView` + bottom inset.
- Chip rows are reimplemented in search source pills, search suggestion chips, Files filters, Library segments, Settings language/region/quality cards, playlist manage buttons and API-key pager tabs.
- Text styling is repeated at call sites even though `AppText` encodes the token type scale.
- Icon targets are re-derived per screen instead of using `IconButton`’s 44 pt hit-area policy.

### C2. Header / top-bar drift
- Home: greeting + language/name + icon actions, hand-built in `home-tab.tsx`.
- Search: compact header (`compactHeader`).
- Library: display title + subtitle.
- Files: display title only.
- Assistant: its own header inside `assistant-tab.tsx`.
- Pushed routes: `ScreenHeader` (artist, charts, playlist, stats, settings, cache, memory, persona, lyrics, updates, file-viewer).
- Player and API keys: hand-rolled headers that duplicate `ScreenHeader` anatomy but not its 44 pt/back-fallback behaviour.
Result: the top of the screen changes height, typography and back semantics between tabs and between pushed routes.

### C3. Empty-state language is fragmented
`EmptyBlock` is the de-facto standard (Home shelves, playlist, charts, artist, library, files, stats, memory, file-viewer, updates). Bespoke alternatives:
- Search: its own icon/title/body blocks for idle, error and no-results.
- Memory: bespoke “Nothing saved yet” card.
- Lyrics: centred title/body text.
- Player: vinyl-disc empty composition.
- Queue: `QueueEmpty`.
- Not-found: its own 404 composition.
Some bespoke treatments are justified (player, queue, 404); Search and Memory are not.

### C4. Loading language is fragmented
- Skeletons: Home shelves, Charts grid, Playlist card list, Playlist track list, Library, Files.
- Centred `ActivityIndicator`: Artist, Lyrics, Persona, API-key status.
- Plain text: Memory list title (“Loading…”).
- No loading state: Settings profile fields (silently blank until prefs resolve), Cache (instant), Stats (local).
For a user, the app appears to “know how to load” on some screens and “think” on others.

### C5. Error recovery is uneven
- Retry present: Home shelves, Charts, Playlist, Files, Memory, File viewer, Search, Lyrics, Updates, API keys (inline).
- **No retry:** Artist initial load renders `EmptyBlock` with no `actionLabel`/`onAction`; the only recovery is back-then-return.
- **No read-failure signal:** `loadPersona()` deliberately swallows storage errors and resolves `DEFAULT_PERSONA`; the screen therefore cannot tell “no persona yet” from “read failed”, and Save can overwrite the stored persona with an empty one (Memory solved the same problem with `isMemoryLoadFailed()`).
- **API keys read failures are silent:** `getAllApiKeys()`/`getBackupKeys()` catch and leave empty fields, so a storage error looks like “no key configured”.
- Search cannot distinguish offline from zero results; both look like a generic failure or “No results”.

### C6. Remote-list state machine is copy-pasted
Charts, Playlist card list, Playlist track list, Home feed hooks and several library panes each implement `{ key, data, error }` + `retryToken` + `seqRef` + `refreshing` + “resolved = state.key === key”. The logic is correct but repeated; a shared `useRemoteList` would remove ~400 lines and guarantee identical retry/refresh semantics.

### C7. Keyboard handling is inconsistent
- Good: Settings (`keyboardShouldPersistTaps`, dismiss-on-drag), API keys (manual keyboard-height padding), Persona (`KeyboardAvoidingView`), Setup (`KeyboardAvoidingView` on iOS).
- Missing: Memory has a bottom composer and a multiline edit field but **no `KeyboardAvoidingView`**; File viewer’s find bar and password modal likewise rely on the OS.
- Setup passes `behavior={undefined}` on Android; acceptable only if `windowSoftInputMode` is guaranteed, which is not documented.

### C8. Accessibility: strong base, specific gaps
Fixed already: 44 pt `EmptyBlock` action, radio groups, tab/tablist semantics on the API-key pager, waveform increment/decrement actions, progressbar roles (mini-player, PDF, update download), live regions for chat replies/tools, reduced-motion handling in most animated components.
Remaining:
- File-viewer password modal: raw `Modal`, no `accessibilityViewIsModal`, no roles/labels on Cancel/Unlock.
- API-key readiness dots communicate status by colour only (the “n of 3 ready” text is adjacent but not programmatically tied to each dot).
- Queue drag affordance is a gesture-only grip; the row has no “move up/down” actions for VoiceOver/TalkBack.
- Carousel provider cards rely on horizontal swipe; pager tabs exist but sit below the cards.
- Several text-only actions (`Rename`, `Share`, `Delete`, `Clear all`, `Save`) rely on `hitSlop` rather than a 44 pt visual box.

### C9. Bottom insets and mini-player clearance are now consistent (non-finding)
All pushed scrolling screens use `spacing.xxl + useMiniPlayerInset()`; tab panes reserve `layout.miniPlayer + spacing.xxl`. Do not re-open this.

### C10. Copy voice splits between consumer and developer
- Consumer-appropriate: Home, Player, Library, Settings, Memory, Persona.
- Developer-facing: Cache (“JS caches”, “Tab JS heap”, “entries · ~bytes”), Updates (“runtime version”, “channel”, “EAS Update”, “GitHub Actions”), API keys backup section (long personal aside, small type).
These are shipped screens; the jargon should live behind a “Details” disclosure or be rewritten.

### C11. Verified performance hotspots
- Stats: `CountUp` calls `runOnJS(setDisplay)` on every animation frame for three counters; on low-end Android this competes with the entrance animation. Drive the text on the UI thread (`useAnimatedProps` with a text component) or drop the count-up for large values.
- Library StatsPane duplicates the same stats but renders instantly (no count-up), so the two surfaces disagree visually.
- Do not “fix” the large-list systems: queue chunking/art windowing, Home shelf windowing and artwork visibility are deliberate and documented.

### C12. Motion and reduced motion are largely correct
Token durations/springs are used widely; `useReducedMotion` is honoured by the splash, backdrops, skeleton shimmer, player sheets, provider cards and count-ups. The remaining motion work is consolidation, not correctness.

---

## 3. Per-route audit

### 3.1 `/` — `src/app/index.tsx` (216)
**Purpose & sections.** First-run welcome and routing gate: neon ambient backdrop, animated EQ mark, “Eeshara” hero, tagline, primary CTA, “No account needed” caption.
**Actions.** Get started (loads stored prefs, then `/home` or `/setup`).
**States.** Implemented: prefs-loading CTA (`loading` + disabled), reduced motion. Missing: failure differentiation — `loadPreferences()` rejection is deliberately treated as “new user”, so a returning user with a storage error is sent to onboarding with no explanation.
**Issues.**
- CTA always says “Get started”; returning users get onboarding language even when the next screen is Home.
- No secondary path (“Restore / I already have a profile”) and no error/ retry when prefs fail.
- EQ mark has an `accessibilityLabel` but is decorative; it should be hidden from screen readers.
**Improvements.** **QW** label the CTA from the resolved prefs (“Continue listening” vs “Get started”) and hide the decorative EQ. **M** distinguish read failure from “no profile”, with retry. **L** first-run feature tour or account-free restore.

### 3.2 `/setup` — `src/app/setup.tsx` (406)
**Purpose & sections.** One-screen profile setup: back, two-dot indicator, “Tell us about you” / “Three quick things”, name field, language radio grid, region radio grid, “Start listening”, inline save error.
**Actions.** Back (falls back to `/`), name entry, language/region selection, save + replace to Home.
**States.** Implemented: saving/loading CTA, disabled until valid, inline save failure, device locale defaults, reduced motion. Missing: no skip, no explanation of why region matters beyond a hint, no search for long region lists.
**Issues.**
- **Two dots contradict “Three quick things” and the one-screen flow.** The indicator implies a step that never exists.
- Language/region grids duplicate Settings’ cards with different sizing and labels.
- Android `KeyboardAvoidingView` behavior is `undefined`; the CTA can sit under the keyboard on some devices.
- Back is a 40-ish glyph with hitSlop; fine, but visually smaller than the primary action.
**Improvements.** **QW** remove the dots or make them a real progress indicator; align the subtitle. **M** extract one `PreferenceGrid` shared with Settings; add region search. **L** true multi-step onboarding with progress and a skip path.

### 3.3 Root layout — `src/app/_layout.tsx` (285)
**Purpose & sections.** Fonts (Poppins/Righteous), preferences hydration gate, provider nesting (PlayStats → Favorites → Player → Downloads → SavedPlaylists → Toast), dark navigation theme, stack (player/queue modals, file-viewer slide), global mini-player, router error boundary, LogBox suppression for nested VirtualizedLists.
**Actions.** Route hosting, splash dismissal, global playback bubble.
**States.** Implemented: hydration, font loading, error boundary. Missing/verify: font-load failure has no visible fallback; the error boundary’s recovery is retry-centric.
**Issues.**
- **The hidden-bubble route list exists twice** — `_layout.tsx` and `use-mini-player-inset.ts` — with an explicit “keep in sync” comment. Drift will either cover content or float a bubble over a player.
- Global LogBox suppression hides a real nested-list warning instead of fixing the composition.
- Error boundary offers only “Try again”; a persistent failure loops with no “Go home” escape (the raw message is correctly dev-only).
**Improvements.** **QW** export one shared `HIDDEN_BUBBLE_ROUTES` constant. **M** error boundary with sanitized copy + “Go home”. **L** typed route registry that drives bubble visibility, insets and modal presentation.

### 3.4 Tabs layout — `src/app/(tabs)/_layout.tsx` (54)
**Purpose & sections.** Native five-tab bar: Home, Search, Assistant, Files, Library; opaque, never minimises, labelled icons, history back behaviour.
**Actions.** Tab switching; native long-press/back behaviours.
**States.** Static; no badges.
**Issues.**
- No badge for active downloads, unread assistant reply, or queue count; Library (the destination for saved content) is last while Assistant sits in the middle.
- `minimizeBehavior="never"` and opaque bar are deliberate; they interact correctly with the bubble inset.
**Improvements.** **QW** download badge on Library and a small dot on Assistant when a reply lands off-tab. **M** reorder to Home/Search/Library/Files/Assistant or make order configurable. **L** per-tab state restoration tests + tablet split view.

### 3.5 `/home` — `(tabs)/home.tsx` + `home-tab.tsx` (159 + 534)
**Purpose & sections.** Greeting, language/name, settings/sleep actions, continue-listening hero (swipeable picks with play/pause), then nine shelves: History, Downloads (conditional), Your Top 50, Trending, Artists, Favourites, Mood playlists, All-language trending, Saved playlists.
**Actions.** Play/pause hero, browse picks, play shelf track, see-all, open artist/playlist/mood, sleep timer, settings, pull-to-refresh.
**States.** Implemented: skeleton shelves, per-shelf error with retry, empty blocks, conditional shelves, offline banner, partial-feed tolerance. Missing: no unified page-level error (by design), no skeleton for Artists (initial-letter fallback is deliberate).
**Issues.**
- **Nine shelves plus hero is a very long decision surface**; the prior redesign deferred consolidation, so this is a product decision, not a bug.
- Home is the only tab with an offline banner; Search, Library and Assistant do not surface connectivity.
- Header is custom and does not match Library/Files/Search.
- `openSavedPlaylist` logic is duplicated with Library.
**Improvements.** **QW** move the offline banner into `TabScreen` so every tab gets it. **M** consolidate to 4 sections (For You / Trending / Moods / Library) behind “See all”. **L** ranked, personalised feed with a “why this?” signal.

### 3.6 `/search` — `(tabs)/search.tsx` + `search-tab.tsx` (5 + 677)
**Purpose & sections.** Search across JioSaavn + YouTube: compact header, search field, source pills (Combine/JioSaavn/YouTube), suggestion chips, history, results, load-more, idle/error/no-results states.
**Actions.** Type, submit, change source, tap suggestion/history, clear text/history, retry, open/play track, track menu.
**States.** Implemented: idle with trending suggestions, loading, success, error retry, empty, load-more error. Missing: offline vs empty distinction; no “search within” scope; no result count/sort.
**Issues.**
- **Bespoke idle/error/empty blocks** duplicate `EmptyBlock` and drift in spacing/typography.
- Source pills and suggestion chips are bespoke; `ui/Chip` exists.
- Error copy is generic (“Search failed / Something went wrong”); a network failure and a provider failure look the same.
- Autofocus on first focus plus dismiss-on-blur can bounce the keyboard when tapping source pills.
**Improvements.** **QW** use `Chip` and `EmptyBlock`, add a “Clear and search again” action to the no-results state. **M** distinguish offline/provider/empty and show a retry that preserves the query. **L** filters (language, duration, year), result sorting and “search in playlist”.

### 3.7 `/library` — `(tabs)/library.tsx` + `library-tab.tsx` (35 + 871)
**Purpose & sections.** Segmented library: Playlists, Downloads, Favourites, History, Stats. Playlist quick actions (“Add playlist”, “New playlist”), saved playlist cards, active downloads, liked songs, recently played, stats pane.
**Actions.** Add/create playlist, open/rename/remove playlist, play track, download controls, open full stats/Top 50.
**States.** Implemented: skeletons, empty blocks per pane, active-download rows, confirmations. Missing: no bulk selection, no sort/filter, no storage summary.
**Issues.**
- **StatsPane duplicates `/stats`** with different markup and animation: it caps artists at 5 (route caps at 10), has no count-up, and shows “Artists = 5” for users with more.
- Local `formatCount` (line 65) duplicates `utils/format-count.ts`.
- Segments are bespoke pills; `Chip` exists.
- Playlist management is crowded into per-card text buttons.
**Improvements.** **QW** replace local `formatCount`, use `Chip` for segments. **M** extract a shared `StatsSummary` used by both Library and `/stats`. **L** bulk select, sort, storage management and playlist folders.

### 3.8 `/files` — `(tabs)/files.tsx` + `files-tab.tsx` (33 + 667)
**Purpose & sections.** Android document browser: permission gate, unsupported-platform gate, filter chips (All/PDF/Sheets/Text) with counts, recent files, empty/error states, dev-only sample fixtures.
**Actions.** Allow access, “I already allowed it”, refresh/retry, filter, open file, share.
**States.** Implemented: android-only, android-version, needs-rebuild, permission unknown/denied, loading skeleton, error, empty, filter-empty. This is the strongest state coverage in the app. Missing: no search, sort, folder navigation, or multi-select.
**Issues.**
- Filter chips are bespoke (again).
- `formatSize` is duplicated in `file-viewer.tsx`.
- Permission copy is a wall of text; “I already allowed it” is a text-only secondary action.
- Sample fixtures are intentionally dev-only; do not remove.
**Improvements.** **QW** shared `formatSize`; align the secondary permission action to 44 pt. **M** use `Chip`, add name/date/size sort and a search field. **L** folder browsing and batch share/delete.

### 3.9 `/assistant` — `(tabs)/assistant.tsx` + `assistant-tab.tsx` (5 + 1,884)
**Purpose & sections.** AI chat with music tools: custom header, sessions drawer/sheet, welcome suggestions, message list with markdown/charts, tool-status rows, model picker, attachment tray, composer, missing-key CTA, error banners.
**Actions.** Send/stop, new chat, switch/rename/delete session, pick model, attach files, retry, copy, play/queue music from replies, open lyrics/queue, open persona/memory/API keys.
**States.** Implemented: empty welcome, streaming, tool running, no-keys, model unavailable, attachment pending, error, offline-ish network failures. Strong.
**Issues.**
- Header is custom and visually unrelated to the other four tabs.
- Session management is hidden behind the header icon; renaming/deleting is gesture/menu-dependent.
- Streaming completion and tool transitions are announced, but partial-token updates are not throttled for screen readers (announcement at reply end is correct; avoid per-token).
- Markdown + chart renderers are large and duplicated in spirit with `chart-block.tsx`; keep them, but add a “copy raw” escape hatch when a block fails to parse.
- Attachment limits/errors are not visible until send time.
**Improvements.** **QW** adopt the tab header pattern + a visible “Chats” button label. **M** message actions (copy/regenerate/edit) and attachment validation before send. **L** session search/export, prompt presets, and a tool-trace disclosure.

### 3.10 `/player` — `src/app/player.tsx` (1715)
**Purpose & sections.** Full player: drag handle, close, now-playing/sleep header, blurred artwork backdrop, artwork card with source chip/like, title/artist/album, YouTube stats, waveform + times, transport, action bar (save, lyrics, queue, playlist, sleep), UP NEXT bar, empty vinyl state.
**Actions.** Close, sleep timer, like, download, open lyrics, open queue, add to playlist, play/pause, previous/next, seek via waveform, swipe down (handle only) to dismiss, swipe up to queue.
**States.** Implemented: no-track vinyl, buffering spinner, playback error text, download progress, sleep active/inactive, reduced motion. Missing: no explicit “stream unavailable / retry” block; no playback-speed control.
**Issues.**
- **Two sleep-timer controls** (centre chip when active + right moon) with two cancel paths; the visual chip is 28 pt high and leans on `hitSlop`.
- Waveform is a stylised 40-bar scrubber, not derived from audio peaks; acceptable, but users may read it as a real waveform.
- Artist/album text is not tappable, so “go to artist/album” is missing from the most obvious place.
- Header duplicates `ScreenHeader`/`IconButton` patterns; the 68 pt play button and side controls are tokenised but bespoke.
**Improvements.** **QW** one sleep control (moon opens sheet; when active the chip is the only cancel). **M** make artist/album open their routes; add a buffering/error retry block. **L** real peak waveform or synced lyrics on the artwork deck.

### 3.11 `/queue` — `src/app/queue.tsx` (538)
**Purpose & sections.** Full-screen queue: grabber, UP NEXT header + count + close, sortable played/current/upcoming rows, swipe-to-remove upcoming, “Show N more”, “Clear queue”, empty state.
**Actions.** Drag reorder (grip only), tap to play, swipe remove, show more, clear with confirm, close/dismiss.
**States.** Implemented: empty, long list chunked at 100, played/current/upcoming, artwork windowing, delete animation. No loading/error (local).
**Issues.**
- **Nearly identical dismiss gesture is defined twice** (`dismissGesture` and `headerDismissGesture`); extract one factory/hook.
- No visible remove action and no undo after swipe removal; “Clear queue” confirms, single removals do not.
- No “jump to now playing” for long queues; “Show more” is manual.
- Grip has a drag label on a `View` but no accessibility move-up/down actions.
**Improvements.** **QW** share the dismiss gesture; add an undo toast for swipe removal. **M** visible remove button, jump-to-current, move-up/down accessibility actions. **L** search/filter within queue and a virtualised sortable list.

### 3.12 `/lyrics` — `src/app/lyrics.tsx` (184)
**Purpose & sections.** Lyrics for the currently playing track: header, loading, ready text + source attribution, error retry, empty, no-track with “Browse home”.
**Actions.** Back, retry, browse home, select text.
**States.** Implemented: loading/ready/empty/error/no-track. Strong separation of error vs empty. Missing: copy/share, font size, auto-scroll, synced timing.
**Issues.**
- Loading is a centred spinner + text rather than a text skeleton.
- No copy/share or font-size control, despite lyrics being a long-reading surface.
- A track change while the screen is open re-fetches correctly, but there is no “follow current track” indicator.
**Improvements.** **QW** copy/share actions in the header. **M** font-size/line-height control and pull-to-refresh. **L** time-synced lyrics with auto-scroll and tap-to-seek.

### 3.13 `/artist` — `src/app/artist.tsx` (435)
**Purpose & sections.** Artist catalog: header, hero (avatar from first track, name, song count, Play all), Songs section, infinite paging, error/empty, playlist picker.
**Actions.** Back, play all, play track, track menu, load more/retry more.
**States.** Implemented: initial spinner, ready, empty, pagination spinner, pagination error retry at the footer. **Missing: initial error has no retry** — the `EmptyBlock` has no action, so the screen dead-ends.
**Issues.**
- **Dead-end error state** (top finding).
- Hero avatar is “first catalog cover”, which may not be the artist; no dedicated artist image call.
- Loading uses a spinner, not the `SkeletonRows` used by playlist/search.
- Generic `ScreenHeader title="Artist"` while the hero already carries the name (duplicate title).
- No pull-to-refresh; a failed initial load can only be recovered by navigating away.
**Improvements.** **QW** add `actionLabel="Try again"` + retry token to the initial error. **M** use `SkeletonRows` + pull-to-refresh; use the artist-search image as hero. **L** albums/singles/related-artists sections and follow.

### 3.14 `/playlist` — `src/app/playlist.tsx` (923)
**Purpose & sections.** Two screens in one file. Card-list mode (language/trending/featured) with 2-column grid, refresh, skeleton, error/empty. Track-list mode (playlist/album/YouTube/custom/favorites/downloads/history/top50/picks) with hero, manage row (rename/share/delete), Play all/Shuffle, active-download section, track list, empty/error/loading, picker sheet.
**Actions.** Open card, play all, shuffle, play track, track menus, rename/share/delete custom playlist, refresh, retry, load more.
**States.** Implemented: loading/ready/error/empty on both modes, custom-local, downloads, picks, refresh. Missing: no reorder/remove for custom playlists, no “add tracks” search, no multi-select.
**Issues.**
- 923 lines and two distinct screens; the card/track loaders duplicate the same pattern as Charts and Home.
- Share includes only the first 10 tracks — surprising for a “Share playlist” action.
- Rename/Save/Share/Delete are text buttons competing with the hero; no overflow menu.
- `refreshing={isLoading}` on the track list also spins during initial load, double-signalling.
**Improvements.** **QW** extract the remote-list state hook and split card/track screens into files. **M** overflow menu for manage actions; share full list or a link. **L** reorder/remove tracks, add-track search, import/export.

### 3.15 `/charts` — `src/app/charts.tsx` (258)
**Purpose & sections.** Top charts: header, skeleton grid, error retry, 2-column chart grid with pull-to-refresh, “Trending now” count, empty state.
**Actions.** Back, open chart, refresh, retry.
**States.** Implemented: loading/ready/error/empty/refresh. Missing: no region selector or chart-type filter.
**Issues.**
- Duplicates Playlist card-list and Library loading logic almost line for line.
- Cards show chart title/subtitle but no rank/trend signal; “Top charts” is visually identical to a playlist grid.
- No offline wording; error is raw provider text.
**Improvements.** **QW** shared remote-list hook; rank badges or trend arrows. **M** region/chart filters. **L** chart history and “movers” insights.

### 3.16 `/stats` — `src/app/stats.tsx` (366)
**Purpose & sections.** Listening stats: gradient hero (total time, plays, songs, artists), top-artist ranked rows with bars, empty state, “Open Your Top 50”.
**Actions.** Back, open artist, open Top 50.
**States.** Implemented: ready/empty. No loading/error (local state). Missing: time range, top-tracks preview, reset stats.
**Issues.**
- **“Artists” is `topArtists.length`, capped at 10** — not the number of distinct artists. Library’s pane has the same bug capped at 5.
- Three `CountUp` components call `runOnJS` per frame.
- The hero says “in your top 50” but total plays/songs are all-time; the label is only accurate for time.
- No time filter, so the screen cannot answer “this week”.
**Improvements.** **QW** compute distinct artists from the full map (or stop labelling it as a total); reduce count-up work. **M** range filter (week/month/all) + top-tracks list. **L** listening calendar/insights and shareable year-in-review.

### 3.17 `/cache` — `src/app/cache.tsx` (223)
**Purpose & sections.** Cache inspector: note, live RAM row (web only), JS cache rows with entry/byte counts + Clear, image memory/disk rows, Clear all with confirm.
**Actions.** Clear individual cache, clear image memory/disk, clear all, back.
**States.** Implemented: ready; per-clear success/failure toasts; confirm for clear-all. Missing: loading/error (JS caches are synchronous), last-cleared timestamp, total size.
**Issues.**
- **Developer-facing copy in a consumer settings screen**: “JS caches”, “Tab JS heap”, “entries · ~bytes”, “native decoded artworks”.
- On native the RAM row is hidden entirely, so the screen’s headline promise (“watch the number drop”) does not apply.
- No total cache size or per-row size bar; users cannot judge what is worth clearing.
**Improvements.** **QW** rewrite copy for users; show a total size summary. **M** group “Free up space” vs “Advanced diagnostics”; add last-cleared. **L** automatic cache budget/cleanup policy.

### 3.18 `/file-viewer` — `src/app/file-viewer.tsx` (1167)
**Purpose & sections.** Document viewer. Text: find bar, highlighted matches, word/line stats, copy all. PDF: native renderer, page badge, horizontal/vertical toggle, colour invert, reading progress, password modal, “needs full build” fallback. Sheets: sheet tabs, table preview, truncation notice.
**Actions.** Find/close find, share/open external, retry, toggle PDF layout/invert, switch sheet, copy text, unlock password.
**States.** Implemented: loading (skeleton for text/sheets, overlay for PDF), ready, error + retry + external open, empty text, PDF-unavailable, password required/incorrect. Excellent coverage.
**Issues.**
- **Password modal is a raw `Modal`** with no `accessibilityViewIsModal`, no roles/labels on Cancel/Unlock, and no `KeyboardAvoidingView`.
- Find highlights every match but offers no next/previous/jump; the count is the only navigation.
- Sheet preview is fixed to 200×24 cells with a fixed 112 px column width; at large text sizes cells clip.
- `formatSize` duplicates Files; `MAX_*` constants are reasonable but invisible until truncation.
**Improvements.** **QW** move the password prompt onto `AnimatedSheet` (or add modal semantics + labels). **M** find next/prev with scroll-to-match; responsive column width. **L** full-sheet browsing/selection/export.

### 3.19 `/memory` — `src/app/memory.tsx` (462)
**Purpose & sections.** User-authored assistant memory: explanation, composer, list header + Clear all, load-error retry, bespoke empty, note cards with edit/delete, inline edit mode.
**Actions.** Add note, edit, cancel/save edit, delete with confirm, clear all with confirm, back.
**States.** Implemented: loading, load error + retry (via `isMemoryLoadFailed`), empty, saving, editing. Strong.
**Issues.**
- **No `KeyboardAvoidingView`**, despite a bottom composer and a multiline editor; the keyboard can cover the active field.
- The 500-character limit is enforced but not shown; the composer gives no count.
- Empty state is bespoke while the error state uses `EmptyBlock`.
- Editing a note re-adds it at the top (the store is append-only), so “edit” silently reorders the list.
- No timestamps, pinning or categories.
**Improvements.** **QW** add `KeyboardAvoidingView` + a character counter. **M** show created/updated time; preserve order on edit (or label the behaviour). **L** categories/pinning and “what the assistant used” transparency.

### 3.20 `/persona` — `src/app/persona.tsx` (270)
**Purpose & sections.** Assistant voice: header, intro, name field (50), personality brief (2000) with counters, Save, “Back to settings”.
**Actions.** Back (header + ghost button), edit fields, save.
**States.** Implemented: loading spinner, saving, toast on success/failure. **Missing: load-failure state** — `loadPersona()` catches storage errors internally and resolves defaults, so the screen cannot distinguish “no persona yet” from “read failed”.
**Issues.**
- **A failed read looks like an empty persona**: the form is editable and Save is enabled, so the user can overwrite a stored persona with blanks. Memory solved this with an `isMemoryLoadFailed()` flag; Persona has no equivalent.
- Save is enabled when nothing changed or when both fields are empty; no dirty-state guard or discard confirmation.
- Duplicate back affordance (“Back to settings” + header).
- Loading is a spinner; the form then snaps in.
**Improvements.** **QW** expose a load-failure flag from `state/persona` and show an inline error with retry. **M** disable Save until loaded/unchanged + dirty guard. **L** persona presets/templates and a “preview reply” sandbox.

### 3.21 `/api-keys` — `src/app/api-keys.tsx` (1693)
**Purpose & sections.** Provider credentials: hand-rolled header, animated popup, readiness row (3 dots + “n of 3 ready”), horizontal card carousel (Gemini/NVIDIA/Tavily), per-card status (Not set/Unsaved/Saved/Error/Testing), key input + reveal, per-card Save, backup-key steps/slots for supported providers, pager tabs, caption.
**Actions.** Back, type, reveal, save (blur/submit/button), open provider key page, manage backup slots, switch provider, dismiss popup.
**States.** Implemented: testing, saved/unsaved/error, popup tones, backup empty/filled, keyboard padding, carousel position. **Missing: loading and read-failure states** — `getAllApiKeys()`/`getBackupKeys()` catch silently, so a storage failure renders “Not set” with empty fields and invites the user to paste a key again.
**Issues.**
- **Carousel + pager below the cards** hides two of three providers; the readiness dots are colour-only and not labelled per provider.
- Header is hand-rolled (not `ScreenHeader`) and duplicates its anatomy.
- Backup-key section is dense: long personal aside, small type, four slots per provider; it reads as a different product from the clean key cards.
- Per-card Save plus on-blur/debounce means “Saved” can appear before the user expects; the status vocabulary (Unsaved/Saved/Error) is good but the save model is not explained.
- 1,693 lines for one screen; carousel measurement, keyboard and save logic are interleaved.
**Improvements.** **QW** use `ScreenHeader`; replace colour-only dots with labelled provider readiness; add a read-failure banner with retry. **M** vertical provider list or labelled tabs above the cards; trim the backup aside to 2–3 sentences. **L** validation/test result per slot, import/export, key rotation.

### 3.22 `/settings` — `src/app/settings.tsx` (722)
**Purpose & sections.** Profile hero; Profile (name, language grid, region grid, Save, hints); Playback (sleep, stats, autoplay switch, audio quality); Assistant (keys, persona); Data (clear search, clear recently played, memory, share library, cache, reset); About (version, copy, updates, terms).
**Actions.** Edit/save profile, language instant apply, region, sleep, stats, autoplay, quality, keys/persona/memory/cache/updates/terms, share library, reset.
**States.** Implemented: prefs load failure toast, dirty tracking, Android back guard, save success/failure toast, confirmations, keyboard persistence. Strong.
**Issues.**
- **Mixed save model:** language applies instantly (and changes recommendations) while name/region need Save; the hint explains it but the interaction still surprises.
- No appearance section (text size, motion, accent) — “dark theme only” is stated, but accessibility text size is not addressed.
- “Reset app” copy lists name/language/region/history/favorites but not playlists/downloads/memory; the destructive scope should be exact.
- Region grid can be long with no search.
- “Share library” exports JSON but there is no import/restore counterpart.
**Improvements.** **QW** make the save model consistent (autosave name/region or defer language) and audit the reset copy. **M** appearance section + library import. **L** account-free encrypted backup/restore and cross-device migration.

### 3.23 `/updates` — `src/app/updates.tsx` (535)
**Purpose & sections.** OTA update status: header, status card (icon/title/body/progress/button), “This build” info rows, “How updates arrive” steps, footer.
**Actions.** Check, download, restart, back.
**States.** Implemented: checking/available/downloading (progressbar)/up-to-date/error/disabled (Expo Go), last-checked. Strong.
**Issues.**
- **Developer documentation is the main content**: runtime version, channel, update ID, EAS Update, GitHub Actions, manual preview runs. A normal user needs “Up to date / Update ready / Restart”.
- No changelog/release notes for the available update.
- “This build” rows are useful for support but should be behind a disclosure.
**Improvements.** **QW** hide technical rows behind “Details”; lead with user-facing status. **M** show release notes. **L** staged rollout/rollback controls (operator-facing, not necessarily in-app).

### 3.24 `+not-found` — `src/app/+not-found.tsx` (76)
**Purpose & sections.** 404 for unknown/stale deep links: code, title, body, “Go home”.
**Actions.** Go home.
**States.** Static.
**Issues.**
- Only one recovery path; no “Go back” even when history exists.
- No search entry, so a stale song/playlist link cannot be recovered in place.
- Visually separate from the app’s `EmptyBlock` language.
**Improvements.** **QW** add a secondary “Go back” when `router.canGoBack()`. **M** add “Search instead”. **L** deep-link repair (match title/ID and redirect).

---

## 4. Duplication table

| Pattern | Occurrences | Recommendation |
|---|---|---|
| Screen shell | 20 routes hand-roll `SafeAreaView` + `ScrollView`; `ui/Screen` unused | Adopt `Screen` incrementally, starting with the 11 `ScreenHeader` routes |
| Header | `ScreenHeader` (11), Home custom, tab headers ×4, Player hand-rolled, API keys hand-rolled, 404 custom | One `AppHeader` with tab/pushed variants; migrate Home, Player, API keys |
| Chip / pill / segment | Search source pills, search suggestions, Files filters, Library segments, Settings language/region/quality, Playlist manage buttons, API-key pager | Adopt `ui/Chip`; add a `SegmentedControl` built on it |
| Empty state | `EmptyBlock` (12+), Search bespoke ×3, Memory bespoke, Lyrics text, Player vinyl, QueueEmpty, 404 | Keep player/queue/404; migrate Search and Memory |
| Loading | Skeletons (Home/Charts/Playlist/Library/Files), spinners (Artist/Lyrics/Persona/API keys), text (Memory) | Use skeletons for list/forms; spinner only for sub-second inline actions |
| Remote list state | Charts, Playlist card, Playlist track, Home feed hooks, Library panes | Shared `useRemoteList` (+ refresh/retry semantics) |
| Error block | `EmptyBlock` with action (most), without action (Artist), no read-failure signal (Persona), bespoke (Search) | Standard `ErrorState` requiring an action; lint against error blocks without recovery |
| Number/byte formatting | `formatCount` local in Library vs `utils/format-count`; `formatSize` in Files + File viewer; `formatBytes` in Cache; `formatMB` in RAM tag | One `utils/format` module |
| Track cell | `TrackRow`, `QueueRow`, `DownloadRow`, `RecentCard`, Library rows | Extract `TrackCell` for art/title/meta; keep gestures per screen |
| Section header | Home `SectionHeader`, Stats custom, Library `SectionHead`, Charts list header, Playlist hero | Shared `SectionHeader` with optional icon/action/count |
| Dismiss gesture | Queue defines the same pan twice; Player has a third page gesture | `useDismissGesture` hook with distance/velocity/axis config |
| Sheet scaffold | `AnimatedSheet` (sleep, playlist picker, add playlist, model picker) vs raw `Modal` (file password) | Move password prompt onto `AnimatedSheet` |
| Bottom inset policy | `useMiniPlayerInset` (correct) vs tab panes’ `layout.miniPlayer` constants | Already consistent; document as the only allowed policy |

---

## 5. Missing features / product gaps

**Playback**
- Playback speed; gapless/crossfade; equalizer; sleep-timer presets beyond the sheet; “go to artist/album” from the player; queue search and jump-to-current; undo for queue removal.
- No “resume where you left off” across app restarts beyond stored history.

**Library**
- Playlist reorder/remove and add-track search; multi-select; folders/tags; storage management for downloads; download quality/size limits; sort and filter.

**Search**
- Language/duration/year filters; sort; “search in playlist/artist”; recent-query editing (remove one); result count; offline state; search history sync (local only by design).

**Artist**
- Albums/singles/related artists; follow; artist image; top songs vs full catalog segmentation.

**Lyrics**
- Synced/time-stamped lyrics; font size; copy/share; auto-scroll; translation/transliteration (large).

**Stats**
- Week/month/all-time ranges; top-tracks list; reset; year-in-review/export.

**Assistant**
- Copy/regenerate/edit a message; session search/export; attachment previews; prompt presets; tool-trace disclosure; per-session model memory explanation.

**Settings / data**
- Appearance (text size, motion, accent); import/restore for the exported JSON; precise reset scope; storage dashboard.

**Files**
- Search, sort, folder browsing, multi-select, batch share; file metadata.

**Updates**
- User-facing changelog; optional auto-check toggle; restart-now affordance if not already present.

**Accessibility**
- Dynamic Type sweep at 200%; modal focus trapping; accessibility actions on drag handles; labelled carousel/readiness; reduced-motion audit of remaining entrance animations.

---

## 6. Top 25 backlog (ranked)

| # | Item | Effort | Why it matters |
|---|---|---|---|
| 1 | Add retry to Artist initial error | QW | Only true dead-end error in the app |
| 2 | Persona: expose load-failure flag + retry, disable Save until loaded | QW/M | Prevents silently overwriting a saved persona |
| 3 | Fix “Artists” counts on Stats + Library (distinct count) | QW | Visible wrong metric on two screens |
| 4 | Add `KeyboardAvoidingView` + character counter to Memory | QW | Composer is unusable when the keyboard covers it |
| 5 | Search: use `Chip`/`EmptyBlock`, add clear/retry, distinguish offline vs empty | QW/M | Most-used discovery surface; generic failures |
| 6 | Unify tab headers (Home/Library/Files/Search/Assistant) | M | Top-bar jumps between every tab |
| 7 | Setup: remove/fix the two-dot indicator | QW | Contradicts “Three quick things” |
| 8 | File-viewer password modal semantics + labels | QW | Raw modal is invisible to screen readers |
| 9 | Library StatsPane → shared `StatsSummary` | M | Duplicate stats with divergent numbers/animation |
| 10 | Extract `useRemoteList` and migrate Charts/Playlist/Home | M | Removes ~400 lines and state drift |
| 11 | Queue: shared dismiss gesture + undo for swipe removal | QW | Duplicated code; destructive action has no recovery |
| 12 | Queue: jump-to-current + visible remove + a11y move actions | M | Long queues are hard to navigate |
| 13 | Player: single sleep control; artist/album links | QW | Two cancel paths and a missing navigation affordance |
| 14 | API keys: `ScreenHeader`, labelled readiness, trim backup aside | M | Hand-rolled header; colour-only status; dense copy |
| 15 | Lyrics: copy/share + font size | M | Long-form surface with no reading controls |
| 16 | Playlist: split file + shared list loader | M | 923-line dual screen; maintenance risk |
| 17 | Playlist custom: reorder/remove/add-track search | L | Core playlist management is missing |
| 18 | Stats: time-range filter + top-tracks list | M | “Stats” cannot answer “this week” |
| 19 | Cache: user copy + total size + last cleared | QW/M | Developer jargon in Settings |
| 20 | Updates: hide dev rows + changelog | QW/M | Consumer screen reads like an EAS console |
| 21 | Assistant: message copy/regenerate/edit | L | Table-stakes chat controls |
| 22 | Artist: albums/related sections + pull-to-refresh | L | Artist page is currently a search-result list |
| 23 | File viewer: find next/prev + responsive sheet columns | M | Find is highlight-only; tables clip at large text |
| 24 | Settings: appearance section (text size/motion/accent) | L | Accessibility and personalisation gap |
| 25 | Library import/restore for the exported JSON | L | Backup exists but cannot be restored |

---

## 7. Do not touch (deliberate / load-bearing)

- **`components/artwork-visibility.tsx` + `utils/visible-artwork.ts`** — screen-scoped artwork switch, delayed blanking, viewability pools. Every shortcut here showed up as RAM growth.
- **Home shelf windowing (`ShelfList`)** — visible-cell windowing; a 200-item shelf intentionally mounts ~8 images.
- **Queue chunking and art windowing** — `QUEUE_RENDER_CHUNK = 100`, `ART_BUFFER_ROWS`, Sortable config, fixed row height. The comments document the memory reasons; do not “virtualise” it casually.
- **Player gesture scoping and rubber-band math** — the page gesture lives only on the drag handle; the linear damping is deliberate. Do not re-wrap the page.
- **Mini-player split contexts + 1 Hz native progress tick** — avoids re-rendering on transport updates.
- **API-key key ring / debounced save / backup slots** — the save model and key-ring migration are deliberate; change with tests, not cosmetics.
- **Search ranking/recovery (`jiosaavn-rank`, `youtube-rank`, `search-recovery`)** — product logic, not UI.
- **Downloads index / stream proxy / cache inventory** — state and network contracts.
- **Markdown renderer + `chart-block`** — large, deliberate native renderers; do not replace with a WebView.
- **Native tabs (`unstable-native-tabs`)** — isolated in one file for a fallback; keep it that way.
- **Splash overlay / ambient backdrop palettes** — brand and first-paint correctness.
- **Design tokens (`constants/tokens.ts`)** — changing values ripples through every screen; add tokens, do not fork them.
- **`files/sample-files.ts`** — dev-only fixtures gate the real permission/empty branches; keep them.
- **Home per-shelf partial-failure design** — one failed shelf must not blank the feed.
- **`EmptyBlock` 44 pt action / Toast 4 s / `AnimatedSheet` reduced-motion** — already fixed; do not regress.
- **Setup save-failure guard** — saving must not navigate home on failure.
- **Player empty vinyl / Queue empty composition** — intentional bespoke states.
- **`docs/redesign-plan.md` and `docs/redesign-todo.md`** — historical ledger; do not rewrite as current state.

---

## 8. Verification notes

- Read every file under `src/app/` (24 files), all five tab components, all component directories listed in scope, all 11 hooks, `constants/tokens.ts`, `constants/backdrops.ts`, and the public exports of `state/` and `api/`.
- Cross-checked `docs/redesign-todo.md` to avoid re-reporting closed items (API-key scroll, queue clear confirm, mini-player controls, `EmptyBlock` target, setup save guard, waveform a11y actions).
- Bottom inset policy verified across 18 call sites; it is consistent.
- The UI-kit adoption claim was verified by import search: `Screen`, `Chip`, `Surface`, `IconButton`, `AppText` have no consumers outside `components/ui`; `Button` has eight route consumers.
- Per request, no `tsc --noEmit`, no `expo lint`, and no source edits were made. The only file written is this report.
