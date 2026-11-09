# Eeshara redesign — live todo

Last updated: 2026-11-07
Source of full audit: `docs/redesign-plan.md`

## At a glance

| Area | Status | Notes |
|---|---|---|
| Design tokens & type scale | **Done** | Semantic colors, spacing, radius, motion, springs, line-heights |
| UI kit primitives | **Done** | `AppText`, `Button`, `IconButton`, `Chip`, `Screen`, `Surface` |
| App shell | **Done** | Token dark theme, splash, error boundary, `+not-found`, one `StatusBar` |
| Native 5-tab navigation | **Done** | `expo-router/unstable-native-tabs`, Home → Search → Chat → Files → Library |
| Ambient backdrop | **Done** | Code-drawn SVG, 5 palettes; `neon` used by Welcome and Setup |
| Full player | **Done (needs device pass)** | Sleeve + console, blurred artwork backdrop, floating action pill, swipe-up queue |
| Queue | **Redesigned this session** | One flat play order — played songs included, numbered from 1, no pinned/highlighted row; swipe-remove restricted to upcoming songs |
| Mini player | **Done** | Split contexts, progress strip + progressbar role, single play/pause control (prev/next/close removed per design) |
| Stats | **Done** | Hero total time, ranked artists, count-up |
| Artist | **Done** | Artist hero, Play all, songs list |
| Persona | **Done** | Shared header, counters, toast, keyboard avoidance |
| Settings / cache / memory / lyrics / API keys | **Done** | Token adoption, memory tap-to-edit, Settings unsaved-changes guard |
| Library segments | **Done** | Playlists / Downloads / Favourites / History / Stats in one tab |
| Charts | **Done** | Pull-to-refresh, measured grid, header polish |
| Playlist | **Done** | Hero, refresh, downloading section, remove-download action |
| Setup / welcome | **Done** | Neon backdrop, save failure surfaced, back fallback, `Button` |
| File viewer | **Done** | Skeleton, sticky table head, numeric alignment, scroll cue, PDF progress, find-in-document, text stats |
| Chat / assistant | **Done** | Typing dots, copy/reply actions, error card with retry, scroll-to-latest, session age |
| App updates | **Done** | `/updates` reads `expo-updates`; GitHub Actions publishes on push to `master` |
| Home shelf consolidation | **Deferred** | Removing shelves is a product decision, not a refactor |
| Shared list-row consolidation | **Partial** | `TrackRow`, `SectionHeader`, `EmptyBlock` exist; `TrackRowShell` / `MediaCard` not extracted |
| A11y / QA sweep | **Partial** | Labels, heading roles, live regions in place; device QA left |

**Rough completion: ~92%.** Navigation, library, backdrop, updates, Chat and File Viewer are done; only product decisions, consolidation refactors and device QA remain.

## Done

- [x] F-01…F-19 token foundation, type roles, surface tiers, motion, springs
- [x] C-01 `Button`, C-02 `IconButton`, C-03 `AppText`, C-04 `Chip`/`Surface`/`Screen`
- [x] N-01 native tabs replace the custom dock
- [x] N-02 `home.tsx` split into `home`, `search`, `library`, `assistant` routes
- [x] N-02b library becomes one tab with Playlists / Downloads / Favourites / History / Stats segments
- [x] N-05 `+not-found`
- [x] N-08 one `StatusBar` in the shell
- [x] N-11 splash renders over the hydration gate
- [x] N-12 error boundary has a home escape
- [x] P-01 player body scrolls, header stays fixed
- [x] P-04 waveform a11y increment/decrement actions
- [x] P-13 page pan scoped to the handle; console owns the queue swipe
- [x] P-14 empty player has a Browse home CTA
- [x] P-15 whole Save pill is now pressable (`DownloadButton` label)
- [x] Blurred artwork backdrop restored (low-res × blur × 3.6 scale)
- [x] Old floating action pill restored
- [x] Swipe up on the console / queue bar opens the queue
- [x] Q-03 clear queue confirms first
- [x] Q-07 queue redesign: one flat play order — played songs included, numbered from 1, no highlighted row
- [x] H-06 charts and playlist pull-to-refresh show a real spinner
- [x] B-01 API keys scroll is always enabled
- [x] B-02 carousel height no longer ratchets upward
- [x] B-03 lyrics separates error from empty and retries
- [x] B-07 setup blocks navigation when the profile save fails
- [x] B-08 `+not-found` exists
- [x] Settings AI card links to persona / memory / API keys
- [x] Stats zero-state no longer shows empty metric cards
- [x] Bottom inset hook applied to every pushed scrolling screen, including `/updates`
- [x] File viewer error state uses `EmptyBlock` with a root-cause message and Try again; PDF remounts on retry
- [x] Playlist delete now uses the cross-platform `confirm` helper
- [x] Setup / settings radio groups labelled; radios announce `checked`
- [x] `EmptyBlock` action already meets the 44 pt target (`control.md`)
- [x] Toast uses `accessibilityRole="alert"` + polite live region
- [x] Mini-player progress strip exposes `progressbar` + percentage value
- [x] Mini-player restored to the slim past layout: artwork toggles playback, title opens the full player, one play/pause control; prev/next/close removed
- [x] Memory notes support tap-to-edit through the append-only store (`addMemory` then `removeMemory`)
- [x] Settings warns about unsaved name/country edits and guards header + Android back
- [x] API keys raw type sizes replaced with `type` roles
- [x] API keys provider switcher is a labelled segmented control (`tablist` / `tab` + selected state)
- [x] Player media/glass colours and gradient stops use `overlay` / `fade` tokens
- [x] File viewer / memory / cache / persona raw spacing and unused styles removed
- [x] `AmbientBackdrop` renders base, glows, music notes and a pulsing visualizer in SVG; `neon` is the 5th palette
- [x] Mini-player bubble hidden on `/` and `/setup`
- [x] `/updates` shows build/runtime/channel/update ID, auto-checks, downloads and restarts
- [x] GitHub Actions `eas-update.yml` publishes preview/production on push to `master`
- [x] CI APK builds bake the `production` channel via `updates.requestHeaders`; publish workflow passes `--environment`
- [x] No `allowFontScaling={false}` remains; section titles expose `accessibilityRole="header"`
- [x] No live `Alert.alert` calls remain (queue and playlist use the shared `confirm` helper)
- [x] Chat: animated typing dots, copy-to-clipboard, error card with Retry, scroll-to-latest pill, recent-chat age labels
- [x] Chat history: search across titles/messages, date groups, last-message previews, message counts
- [x] Chat history: per-row Rename, Duplicate, Share transcript and Delete menu (see `docs/chat-history-audit.md`)
- [x] File viewer: `FileLoadingSkeleton`, sticky table header, numeric column alignment, horizontal-scroll cue, PDF reading progress, find-in-document, word/line stats, live announcements
- [x] File viewer password prompt: modal semantics, labelled input, live error, explicit Cancel/Unlock labels
- [x] Settings: shared `SettingsGroup` / `SettingsRow` primitives replace the local card/row styles
- [x] Artist: initial-load error now has a working Retry (catalog reset + retry token)
- [x] Stats: distinct artist count replaces the capped top-artist list length on Stats and Library
- [x] Player: artist name opens `/artist`; sleep timer has one edit entry point (moon) and one cancel path (chip)
- [x] Player: playback error renders a recoverable card (reason + Retry) instead of a red artist line
- [x] Setup: misleading two-dot progress indicator removed from the single-form header
- [x] Cache: consumer-facing “Storage” screen with an app-cache total and plain-language cache names
- [x] Search: offline vs no-results states, Retry preserves the submitted query, shared `EmptyBlock`
- [x] Memory: keyboard avoidance, live 500-character counter, Return inserts a newline
- [x] Player: “More” sheet — Share track, Copy link, expandable details, mute and ±10% volume (sleep stays in the header)
- [x] Persona: Save gated behind a successful read; rejected loads show a Retry empty state
- [x] Updates: consumer-first auto-check/download/restart, “How updates work” card, diagnostics under Technical details
- [x] Track menu: optional descriptions, section headers and danger tone (existing menus unchanged)
- [x] Playlist picker: already-added tint/check, inline duplicate warning, Recent/Name/Songs sort chips
- [x] `tsc --noEmit` and `expo lint` re-run clean over the combined Chat/File Viewer tree

## In progress / needs verification

- [ ] Device pass on the player: blurred backdrop contrast, pill alignment, swipe-up on deck and queue bar, down-to-dismiss
- [ ] Device pass on stats / artist / persona / Chat / File Viewer screenshots
- [ ] Device pass on `/updates` (Expo Go limitation copy + EAS build flow)
- [ ] Charts grid at narrow widths and large text
- [ ] Playlist: downloads section and rename field at large text
- [ ] Setup: keyboard behavior on Android
- [ ] Device pass on the queue redesign (pinned playing-now card, numbered running order) after Fast Refresh reload

## Left (ranked)

### 1. Product decisions
- [ ] Home: collapse 9–10 shelves into 4 sections; keep or remove Artists / Favourites / Saved shelves
- [ ] Settings: text-size section (needs persisted preference state, outside the UI-only scope)

### 2. Consolidation
- [ ] C-05 extract `TrackRowShell` for track / queue / download / recent rows
- [ ] C-06 default overflow menu on every track row
- [ ] C-07 un-nest hero card pressables
- [ ] C-12 extract `MediaCard` + `ArtworkImage`
- [x] C-08 sheet dialog semantics (`accessibilityViewIsModal`, backdrop hidden)
- [x] C-09 toast live region, error tone, queueing, dock offset
- [x] C-10 mini-player progressbar role done; extra transport buttons intentionally removed
- [x] C-13 `EmptyBlock` action to 44pt

### 3. A11y & polish
- [x] remaining `Alert.alert` calls → in-app confirm/toast
- [x] Dynamic Type limits / `allowFontScaling={false}` removal
- [x] heading roles on all section titles
- [x] radio groups labelled in setup/settings
- [ ] disabled-state announcements on remaining custom controls
- [ ] raw `fontSize` literals outside markdown/chart internals

### 4. Verification
- [x] `npx tsc --noEmit` (clean over the combined tree)
- [x] `npx expo lint` (clean, 0 warnings)
- [ ] device screenshots: player, queue, stats, artist, persona, playlist, charts, setup, updates, Chat, File Viewer
- [ ] short-screen + large-text pass (player deck, queue bar, setup CTA, mini-player row)

## Verification log

| Date | Check | Result |
|---|---|---|
| 2026-11-05 | `tsc --noEmit` | clean |
| 2026-11-05 | `expo lint` | clean |
| 2026-11-05 | bottom insets | applied to all pushed scrolling screens |
| 2026-11-05 | radio groups + mini-player progressbar | roles/values added |
| 2026-11-06 | Impeccable detector (api-keys, player, tokens) | no findings |
| 2026-11-06 | native tabs + library segments | running in Expo Go |
| 2026-11-06 | neon backdrop | Welcome and Setup render notes + visualizer |
| 2026-11-07 | `/updates` | auto-check + download + restart flow wired |
| 2026-11-07 | `tsc --noEmit` | clean after Chat / File Viewer polish |
| 2026-11-07 | `expo lint` | clean (0 errors, 0 warnings) |
| 2026-11-07 | Chat history row actions + Player More sheet | `tsc --noEmit` clean |
| 2026-11-07 | React Compiler fixes (player deps, chat effect/purity) | `expo lint` clean (0 errors, 0 warnings) |
| 2026-11-04 | player blurred backdrop + pill | on-device screenshot OK |
| 2026-11-04 | queue-bar swipe up | opened queue |
| 2026-11-05 | console swipe up | not yet re-tested after ScrollView gesture fix |
| 2026-11-07 | device screenshots | blocked — ADB reports no devices |
| 2026-11-07 | queue redesign shipped | pinned playing-now card + numbered running order; tsc/lint clean |
| 2026-11-08 | queue top wash removed | violet gradient shield over header/list deleted; rows now render on flat `bg` |
| 2026-11-08 | queue flattened to full play order | pinned Playing-now card removed, played songs kept, swipe-remove limited to upcoming, `flexWrap="nowrap"` fixes last-row wrap artifact |
| 2026-11-08 | queue current-row colour restored | playing row uses past `accentFaint` fill + accent grip tint; same row size, tsc/lint clean |
| 2026-11-08 | queue delete panel resized | swipe-to-remove panel is 45% of the row card width (188dp on this 450dp-wide device), height unchanged |
| 2026-11-08 | queue close button rewired | chevron moved outside the header pan (a handler over a Pressable ate the tap); close uses `canDismiss`/`dismiss` with a player fallback |
| 2026-11-08 | mini-player arrival animation | replaced zoom pop with fade + rise (24px docked, 8px inline, 220ms standard easing), fade-sink exit, reduce-motion aware; triggers on first track, not on song change |
| 2026-11-08 | mini-player lift-to-player dissolve | upward drag fades the card out over 96px (commit at 70px), finishes the fade under the player modal, then re-arms 300ms later; short pulls spring and fade back in |
| 2026-11-08 | full-player queue doorway lift and fade | swipe-up on the full player's bottom "UP NEXT" queue bar lifts and dissolves it (90px span), handing over to the `/queue` page smoothly; resets on screen focus |
| 2026-11-07 | device QA resumed — Expo Go `host.exp.exponent`, phone `95YTEU45O7PZGYRO` | connected; Chat + Player screenshots verified |
| 2026-11-07 | mini-player reverted to past slim design | artwork toggles play, title opens player, single play/pause; prev/next/close removed |
| 2026-11-07 | queue page redesigned | pinned Playing-now card + numbered running order; totals/jump/remove/overflow reverted per request |
| 2026-11-07 | chat starters removed | “Try asking” block + `STARTER_PROMPTS` deleted |
