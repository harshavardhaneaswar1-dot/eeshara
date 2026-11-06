# Eeshara redesign — live todo

Last updated: 2026-11-06
Source of full audit: `docs/redesign-plan.md`

## At a glance

| Area | Status | Notes |
|---|---|---|
| Design tokens & type scale | **Done** | Semantic colors, spacing, radius, motion, springs, line-heights |
| UI kit primitives | **Done** | `AppText`, `Button`, `IconButton`, `Chip`, `Screen`, `Surface` |
| App shell | **Done** | Token dark theme, splash, error boundary, `+not-found` |
| Full player | **Done (needs device pass)** | Sleeve + console, blurred artwork backdrop, floating action pill, swipe-up queue |
| Queue | **Done** | Rows, swipe actions, a11y rotor, clear confirmation |
| Mini player | **Done** | Split contexts, progress strip + progressbar role, artwork windowing |
| Stats | **Done** | Hero total time, ranked artists, count-up |
| Artist | **Done** | Artist hero, Play all, songs list |
| Persona | **Done** | Shared header, counters, toast, keyboard avoidance |
| Settings / cache / memory / lyrics / API keys | **Done** | Bug fixes and token adoption in place |
| Charts | **Done** | Pull-to-refresh, measured grid, header polish |
| Playlist | **Done** | Hero, refresh, downloading section, remove-download action |
| Setup / welcome | **Done** | Save failure surfaced, back fallback, `Button`, token type |
| File viewer | **Done** | `EmptyBlock` error + retry, PDF remount, token cleanup |
| Home / search / chat split | **Not started** | Blocked by the 2,540-line `home.tsx` monolith |
| Native 5-tab navigation | **Not started** | Depends on the split above |
| Docked mini-player / bottom insets | **Partial** | Insets added to every pushed scrolling screen; dock itself still floats |
| Shared list-row consolidation | **Partial** | `TrackRow`, `SectionHeader`, `EmptyBlock` exist; `MediaRow` not extracted |
| A11y / QA sweep | **Partial** | Core labels, radio groups, toast live region, mini-player progressbar; device QA left |

**Rough completion: ~70%.** Foundations, player and the high-traffic screens are done; navigation and shared-shell work are the balance.

## Done

- [x] F-01…F-19 token foundation, type roles, surface tiers, motion, springs
- [x] C-01 `Button`, C-02 `IconButton`, C-03 `AppText`, C-04 `Chip`/`Surface`/`Screen`
- [x] N-05 `+not-found`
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
- [x] H-06 charts and playlist pull-to-refresh show a real spinner
- [x] B-01 API keys scroll is always enabled
- [x] B-02 carousel height no longer ratchets upward
- [x] B-03 lyrics separates error from empty and retries
- [x] B-07 setup blocks navigation when the profile save fails
- [x] B-08 `+not-found` exists
- [x] Settings AI card links to persona / memory / API keys
- [x] Stats zero-state no longer shows empty metric cards
- [x] Bottom inset hook applied to stats, artist, playlist, charts, settings, cache, memory, persona, API keys, setup
- [x] File viewer error state uses `EmptyBlock` with a root-cause message and Try again; PDF remounts on retry
- [x] Playlist delete now uses the cross-platform `confirm` helper
- [x] Setup / settings radio groups labelled; radios announce `checked`
- [x] `EmptyBlock` action already meets the 44 pt target (`control.md`)
- [x] Toast uses `accessibilityRole="alert"` + polite live region
- [x] Mini-player progress strip exposes `progressbar` + percentage value
- [x] API keys raw type sizes replaced with `type` roles
- [x] API keys provider switcher is now a labelled segmented control (`tablist` / `tab` + selected state)
- [x] Player media/glass colours and gradient stops now use `overlay` / `fade` tokens
- [x] File viewer / memory / cache / persona raw spacing and unused styles removed

## In progress / needs verification

- [ ] Device pass on the player: blurred backdrop contrast, pill alignment, swipe-up on deck and queue bar, down-to-dismiss
- [ ] Device pass on stats / artist / persona screenshots
- [ ] Charts grid at narrow widths and large text
- [ ] Playlist: downloads section and rename field at large text
- [ ] Setup: keyboard behavior on Android

## Left (ranked)

### 1. Navigation & shell (biggest)
- [ ] N-01 replace local `TABS` state + custom dock with `app/(tabs)/_layout.tsx`
- [ ] N-02 split `home.tsx` into `home`, `search`, `library`, `assistant`
- [ ] N-03 move chat state into `useAssistantSession`; assistant owns a stack
- [ ] N-04 turn the chat sidebar into an Assistant sessions sheet
- [ ] N-06 dock the mini-player above the tab bar; delete the duplicate mount
- [ ] N-07 introduce `<Screen>` shell and migrate all 17 routes
- [ ] N-08 one `StatusBar` in the shell
- [ ] N-10 player / queue / file-viewer become route-level modals

### 2. Screens still to polish
- [x] `file-viewer.tsx` — error/retry, PDF remount, table cells scale with Dynamic Type
- [ ] `library-tab.tsx` — segmented Playlists / Downloads / Favorites / History / Stats
- [x] `files-tab.tsx` — skeleton rows and permission retry target
- [ ] `home-tab.tsx` — collapse 9–10 shelves into 4 sections; real hero
- [x] `api-keys.tsx` — labelled segmented provider tabs and token cleanup
- [ ] `memory.tsx` — tap-to-edit notes (load-error retry done)
- [ ] `settings.tsx` — dirty-state warning; text-size section (autoplay `Switch` done)

### 3. Consolidation
- [ ] C-05 extract `TrackRowShell` for track / queue / download / recent rows
- [ ] C-06 default overflow menu on every track row
- [ ] C-07 un-nest hero card pressables
- [x] C-08 sheet dialog semantics (`accessibilityViewIsModal`, backdrop hidden)
- [x] C-09 toast live region, error tone, queueing, dock offset
- [ ] C-10 mini-player visible prev/next/close (progressbar role done)
- [ ] C-12 extract `MediaCard` + `ArtworkImage`
- [x] C-13 `EmptyBlock` action to 44pt

### 4. A11y & polish
- [ ] remaining `Alert.alert` calls → in-app confirm/toast (playlist done; home remains)
- [ ] raw `fontSize` literals outside markdown/chart internals (home remains)
- [ ] Dynamic Type limits / `allowFontScaling={false}` removal
- [ ] heading roles on all section titles
- [x] radio groups labelled in setup/settings
- [ ] disabled-state announcements

### 5. Verification
- [x] `npx tsc --noEmit`
- [x] `npx expo lint`
- [ ] device screenshots: player, queue, stats, artist, persona, playlist, charts, setup
- [ ] short-screen + large-text pass (player deck, queue bar, setup CTA)

## Verification log

| Date | Check | Result |
|---|---|---|
| 2026-11-05 | `tsc --noEmit` | clean |
| 2026-11-05 | `expo lint` | clean |
| 2026-11-05 | bottom insets | applied to all pushed scrolling screens |
| 2026-11-05 | radio groups + mini-player progressbar | roles/values added |
| 2026-11-06 | Impeccable detector (api-keys, player, tokens) | no findings |
| 2026-11-04 | player blurred backdrop + pill | on-device screenshot OK |
| 2026-11-04 | queue-bar swipe up | opened queue |
| 2026-11-05 | console swipe up | not yet re-tested after ScrollView gesture fix |
