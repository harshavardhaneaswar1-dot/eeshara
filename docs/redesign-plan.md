# Eeshara — Redesign Audit & Change List

Audit of 17 routes (10,128 lines), ~30 shared components, the token layer, and app config.
Baseline at audit time: `tsc --noEmit` clean, `expo lint` clean, 25 modified files snapshotted as `c1c175e`.

---

## 1. Verdict

Eeshara has a **good semantic palette and a real color token file** — that is not the problem.
The problem is that the *middle layer* is missing: there is no navigation model, no control
primitives, no type scale with line-heights, and no shared screen shell.

Everything else follows from that:

- Because tabs are `useState` in a 2,540-line screen, Android back exits the app.
- Because there is no `Button`/`Input`/`Chip`, the same control is 40, 44, 48, or 56pt depending on screen.
- Because `type` has no `lineHeight`, 23 line-heights are hand-written and multiline copy wobbles.
- Because there is no screen shell, 9 of 17 routes reserve 32pt of bottom padding while a floating
  mini-player occupies ~72pt of it.

**This is a structural redesign, not a reskin.** The violet/cyan identity survives; the architecture does not.

---

## 2. What is actually broken (ranked by user impact)

| # | Finding | Evidence |
|---|---|---|
| 1 | API-keys page cannot scroll unless the keyboard is open. Bottom of page unreachable. | `api-keys.tsx:633` inverted `scrollEnabled`; `:347-353` height only grows |
| 2 | Full player clips on short screens / large text, with no scroll escape. | `player.tsx:236-238`, fixed 68pt transport + 68pt queue bar |
| 3 | Floating mini-player sits on top of content on 9 screens that only reserve 32pt. | `_layout.tsx:93-96,139-143` |
| 4 | Android back exits the app from Search/Chat/Files/Library. | `home.tsx:284`, back handled only for sidebar `:523-530` |
| 5 | Lyrics report every network failure as "Genius has no lyrics for this song." | `lyrics.tsx:44-51,57,86-90` |
| 6 | "Clear queue" wipes instantly; every other destructive action confirms. | `queue.tsx:354-369` |
| 7 | Every cold start shows the **Expo logo**, then flashes three different near-blacks. | `splash-icon.png` ≡ `expo-logo.png` (verified by hash); `app.json:13,33` vs `colors.bg` |
| 8 | Reorder and delete in the queue are gesture-only, unlabeled, unreachable by screen reader. | `queue-row.tsx:118,135` |
| 9 | Dark app wrapped in React Navigation's **light** theme. | `_layout.tsx:104` `DefaultTheme` |
| 10 | Type scale has no `lineHeight`; `13/15/17/19/20/23/34` all bypass it. | `tokens.ts:82-91`, 47 raw sizes |

---

## 3. Target architecture

### Information architecture: 5 local tabs → 5 native routes

| Now | After |
|---|---|
| Home (local state) | `/` → **Home** tab |
| Search (local state) | `/search` → **Search** tab |
| Chat (local state) | `/assistant` → **Assistant** tab |
| Files (local state) | `/files` → **Files** tab |
| Library (local state) | `/library` → **Library** tab |
| Sidebar drawer (chat history) | Assistant ▸ sessions sheet |

Native tab bar via `expo-router/unstable-native-tabs` (verified present in `expo-router@57.0.29`).
Each tab owns a stack, so push/pop, deep links, and Android back all become native behavior.

**Confirmed scope:** phone portrait only (keep `orientation: "portrait"`); dark-only theme, but the
navigation theme is rebuilt from tokens instead of React Navigation's light `DefaultTheme`.

### Shell

```
RootLayout (DarkTheme from tokens + providers)
└── TabsLayout (NativeTabs: home, search, library, files, assistant)
    ├── home      → Stack
    ├── search    → Stack
    ├── library   → Stack
    ├── files     → Stack
    └── assistant → Stack
Modal group: player, queue, setup, file-viewer
Docked mini-player: rendered once, above the tab bar, below modals
```

The mini-player stops floating over content. It becomes a **docked bar** inside the tab layout,
with a single source of truth for its height (`layout.miniPlayer`), consumed by every scroll view.

### Visual direction

Keep the identity, remove the noise:

- **One accent** (`#33D9E8`) for actions only. Glows become decoration with a hard cap of one per screen.
- **Two brand gradients** (violet→cyan, violet→indigo) plus a neutral midnight. Retire ember/teal.
- **Three surface tiers** instead of six overlapping veils.
- **Righteous only for moments** — wordmark, hero, now-playing title. Everything else is Poppins.
- **Real line-heights** on every type token; body copy becomes readable.
- **Fewer, larger shelves**: 9–10 horizontal rails collapse to 4 sections behind a segmented control.

---

## 4. Change list

### F — Foundations (`src/constants/tokens.ts`, theme)

- [ ] **F-01** Add `lineHeight` + `letterSpacing` to every entry in `type`; delete the 23 hand-written line-heights.
- [ ] **F-02** Expand `type` to cover real usage: `caption 12/16`, `bodyLg 16/24`, `overline 10/14 +0.8 tracking`, `title 20/28`, `timecode` (tabular).
- [ ] **F-03** Add weight variants (`bodyMedium`, `bodySemiBold`, `bodyBold`) so 47 `fontFamily` overrides after a `...type` spread disappear.
- [ ] **F-04** Split accent into `accentAction` / `accentMuted` / `accentGlow`; cap one glow per screen.
- [ ] **F-05** Collapse 6 veils (`scrim`, `overlay`, `scrimSoft`, `ambientMid`, `scrimFaint`, `ambientFade`) into `overlay = {media, card, sheet, scrim}`.
- [ ] **F-06** Add `surface1/2/3` + `glassWeak/glassStrong`; delete 15 ad-hoc white-alpha values.
- [ ] **F-07** Raise `hairline` `#312E81` → ~`#4B4A93` (currently 1.66:1 on bg, below the 3:1 non-text threshold).
- [ ] **F-08** Add `success` / `successSoft` / `warning` / `onAccent` / `focusRing` (files-tab invents `#4ADE80`).
- [ ] **F-09** Add `*Fade` transparent stops for gradients (`rgba(67,56,202,0)` etc. are hand-written in 3 files).
- [ ] **F-10** Add `motion.easing = {standard, decelerate, accelerate}`; reduce durations to `fast 150 / base 250 / slow 400`, plus `progress`, `skeleton`, `enter`, `exit`.
- [ ] **F-11** Add named springs: `press`, `settle`, `dismiss`, `pop` (6 inline configs currently bypass `springs.*`).
- [ ] **F-12** Add `opacity = {disabled, pressed, muted, played, hint}` (30 literals: 0.4/0.45/0.55/0.7/0.8/0.85).
- [ ] **F-13** Add `icon = {xs,sm,md,lg,xl}` (105 literal `size={N}` values, 10–36) and `control = {sm 32, md 44, lg 56}`.
- [ ] **F-14** Add `layers = {base, dock, sheet, toast, splash}` (raw `zIndex` 20/100/1000 in 4 files).
- [ ] **F-15** Add `layout = {miniPlayer, tabBar, gutter, maxContentWidth}` and `breakpoints = {sm 380, md 600, lg 900}`.
- [ ] **F-16** Normalize `radius` to a monotonic scale + `full` + dedicated `progress` (2.5) and `dot` (3); 20 literals cluster at 12/14/20/34/36/40.
- [ ] **F-17** Extend `spacing` with `2xl 48`, `3xl 64`, `gutter`; 127 literals currently include 1/2/5/6/9/14/18/26/38/76.
- [ ] **F-18** Remove dead tokens or adopt them: `colors.overlay`, `colors.ambientMid`, `shadow.art`, `shadow.panelGlow`.
- [ ] **F-19** Replace `DefaultTheme` with a `DarkTheme` built from tokens at `_layout.tsx:104`.
- [ ] **F-20** Convert `ErrorBoundary` (`_layout.tsx:186-209`) from raw 20/14/15 + `fontWeight` to `type`/`spacing`/`radius`.
- [ ] **F-21** Add a `useTheme()` accessor so components stop importing tokens directly (prerequisite for any future light mode).

### N — Navigation & shell

- [ ] **N-01** Delete `TABS` + the custom dock from `home.tsx:152-170,1734-1775`; move to `app/(tabs)/_layout.tsx` with `NativeTabs`.
- [ ] **N-02** Split `home.tsx` (2,540 lines) into `(tabs)/home`, `(tabs)/search`, `(tabs)/library`, `(tabs)/assistant`.
- [ ] **N-03** Move Chat into `assistant.tsx` with its own stack; move the 19 `useState` into a `useAssistantSession` hook.
- [ ] **N-04** Convert the chat-history sidebar into an Assistant sessions sheet; delete `BackHandler` interception.
- [ ] **N-05** Add `app/+not-found.tsx` with a route back home (currently unknown links fall through to router default).
- [ ] **N-06** Replace the mini-player denylist (`_layout.tsx:93-96`) with a docked bar; remove the duplicate mount in `home.tsx:1734-1736`.
- [ ] **N-07** Introduce `<Screen>` wrapper: safe area + background + header slot + bottom inset policy. Migrate all 17 routes.
- [ ] **N-08** Set `StatusBar` once in the shell, not on 6 screens.
- [ ] **N-09** Fix `router.back()` without fallback in `setup.tsx:167`, `persona.tsx:58`, `api-keys.tsx:363-379`.
- [ ] **N-10** Make `player`/`queue`/`file-viewer` route-level modals with shared transition tokens.
- [ ] **N-11** Cold start renders a blank screen: the hydration gate returns an empty `GestureHandlerRootView` and `AnimatedSplashOverlay` is mounted *inside* it (`_layout.tsx:98`). Render the splash before the gate.
- [ ] **N-12** The error boundary prints raw `error.message` and offers only Retry, which can loop (`_layout.tsx:163`). Sanitize the message and add **Go home**.

### H — Home

- [ ] **H-01** Collapse 9–10 shelves into 4 sections behind `For You / Trending / Moods / Languages`.
- [ ] **H-02** Replace the loading-photo hero with a real "Continue listening" / featured card.
- [ ] **H-03** Remove `paddingBottom: 96` magic (`home-tab.tsx:531`) in favor of `layout.miniPlayer + tabBar`.
- [ ] **H-04** Move the offline banner (`home-tab.tsx:464-497`) into the shell so all tabs get it.
- [ ] **H-05** Fix `radius: 12` on the offline banner → `radius.md`.
- [ ] **H-06** Add pull-to-refresh feedback on `charts.tsx:108` and `playlist.tsx:229` (`refreshing={false}` today).
- [ ] **H-07** Header: 40pt buttons → 44pt `IconButton`; remove the 31 hand-rolled labels.
- [ ] **H-08** Deduplicate `openSavedPlaylist` into one hook (`home-tab.tsx:96` ≈ `library-tab.tsx:20`).
- [ ] **H-09** Remove `allowFontScaling={false}` from 7 sidebar texts (`:1815-1907`).
- [ ] **H-10** Chat: replace the bespoke keyboard math (`:359-387`, duplicate of `api-keys.tsx:184-212`) with `KeyboardAvoidingView` + `keyboardShouldPersistTaps`.
- [ ] **H-11** Missing-key chat error is prose telling users to find "☰ → API keys" (`:996`); add an inline **Add key** button routing to `/api-keys`.
- [ ] **H-12** Closing Search clears the query and forces Home (`:640`). Preserve the last query/results; autofocus on tab entry.
- [ ] **H-13** The Chat tab is a raised icon-only circle while the other four show icon+label (`:1751`). Give it the same anatomy.
- [ ] **H-14** Chat deletion is an undisclosed 400ms long-press (`:1890`). Add a visible per-row overflow menu.
- [ ] **H-15** Send stays enabled while `chatBusy` and silently no-ops on empty drafts (`:1683`). Real disabled state + inline feedback.

### P — Player

- [ ] **P-01** Make the body scrollable; keep the header fixed. Fixes clipping at ≤667pt and 200% text.
- [ ] **P-02** Size artwork from an aspect ratio, not `min(width-48, 300, max(180, height*0.3))` (`:236-238`).
- [ ] **P-03** Replace the fake 40-bar waveform with a real scrubber (or keep bars but derive them from audio peaks).
- [ ] **P-04** Add `accessibilityActions` increment/decrement to the `adjustable` waveform (`:820-828`) — currently unscubbable by VoiceOver/TalkBack.
- [ ] **P-05** Replace the 13 raw `rgba` values (`:1160-1414`) with `glass*` / `surface*` / `overlay.*`.
- [ ] **P-06** Convert the "UP NEXT" bar into a real inline preview (2–3 rows) that survives on every height.
- [ ] **P-07** Give sleep-timer chip a 44pt target (`:1173` is 28pt).
- [ ] **P-08** Surface playback error as a retry block, not a play-button label (`:893`).
- [ ] **P-09** Add `isBuffering` / `error` to `PlayerSnapshot` so the surface can show real states.
- [ ] **P-10** Add `accessibilityLiveRegion` on track change.
- [ ] **P-11** Keep swipe-to-dismiss but add a visible chevron (discoverability).
- [ ] **P-12** Reuse `ScreenHeader`'s back pattern for the close button (`:656-668`).
- [ ] **P-13** Scope the page-wide pan to the handle/artwork. Today it intercepts vertical drags, so a vertical scrub attempt dismisses the player or opens the queue (`:398`).
- [ ] **P-14** "Nothing is playing" offers only a close chevron despite telling users to browse (`:589`); add a **Browse home** CTA.
- [ ] **P-15** The "Save" label sits outside `DownloadButton` (`:1001`), so tapping the visible text does nothing. Make the whole pill pressable.
- [ ] **P-16** Sleep timer has two cancel targets — a 28pt center chip and a right-side moon (`:672`). Collapse to one 44pt control with one behavior.

### Q — Queue

- [ ] **Q-01** Widen the reorder grip to 44pt, add label "Reorder {title}" + `accessibilityActions` move up/down.
- [ ] **Q-02** Add a visible remove button alongside the swipe gesture; both go through undo.
- [ ] **Q-03** Confirm "Clear queue" (or offer undo) — `:354-369` is currently instant destruction.
- [ ] **Q-04** Delete the duplicated dismiss gesture (`:160-183` ≡ `:191-213`).
- [ ] **Q-05** Replace whole-row `opacity: 0.55` for played tracks with muted text colors (`queue-row.tsx:178`).
- [ ] **Q-06** "Clear queue" and "Show more" exist only at the list bottom with no jump-to-current (`:337`). Add a sticky footer or a jump-to-now-playing control.

### C — Shared components

- [ ] **C-01** Create `Button` (primary/secondary/ghost, 44pt min, busy + disabled states). Replaces accent pills at 40/44/46pt in 6 components.
- [ ] **C-02** Create `IconButton` with a 44pt target and derived hitSlop (`track-menu-button.tsx:70` yields ~34pt).
- [ ] **C-03** Create `AppText` with type variants; 292 `<Text>` nodes are styled individually.
- [ ] **C-04** Create `Chip`, `Card`, `ListRow`, `SheetHeader`, `SheetInput` (sheet header/input/CTA copy-pasted across 4 sheets).
- [ ] **C-05** Extract `TrackRowShell` for current/disabled/pressed states; `TrackRow`, `QueueRow`, `DownloadRow`, `RecentCard` currently duplicate the cell.
- [ ] **C-06** Always render a track menu (default long-press menu when no callbacks are passed) — `track-row.tsx:130`.
- [ ] **C-07** Un-nest the hero card pressables (`hero-card.tsx:226`); card becomes a `View`.
- [ ] **C-08** Change `AnimatedSheet` from `role="menu"` to dialog semantics + `accessibilityViewIsModal` + labeled close (`animated-sheet.tsx:152`).
- [ ] **C-09** Toast: add `accessibilityLiveRegion`, an error tone, message queueing, safe-area + mini-player offset (`toast.tsx:41,64,8`).
- [ ] **C-10** Mini-player: visible prev/next/close or `accessibilityActions`; artwork opens player instead of toggling play; progress strip gets `progressbar` role.
- [ ] **C-11** `SectionHeader` title → `accessibilityRole="header"`; "See all" → 44pt target.
- [ ] **C-12** Extract `MediaCard` + `ArtworkImage` (cards duplicate art/title/subtitle with drifting radii and transition timings).
- [ ] **C-13** `EmptyBlock` action 40pt → 44pt with hitSlop.
- [ ] **C-14** Replace raw font strings in `files-tab.tsx:415,489`; remove local mono in `markdown-text.tsx:24-25` → `fonts.mono`.

### L — Library & Files

- [ ] **L-01** Library becomes one screen: Playlists / Downloads / Favorites / History / Stats behind a segmented control (Files keeps its own tab).
- [ ] **L-02** Playlist deletion: visible overflow menu (long-press only today) + confirmation + accessibility hint (`library-tab.tsx:138`).
- [ ] **L-03** Files: skeleton rows instead of a centered spinner (`files-tab.tsx:254`).
- [ ] **L-04** Files: "I already allowed it" → 44pt row target (`files-tab.tsx:237`).
- [ ] **L-05** `file-viewer.tsx`: replace `#05070D` + 2 raw rgba; give PDF error a retry / "open externally".
- [ ] **L-06** `file-viewer.tsx`: fixed `CELL_WIDTH 112` clips at large text — allow horizontal scroll + text scaling.
- [ ] **L-07** `file-viewer.tsx`: `colorScheme="light"` PDF flashes white in a dark app — force dark.
- [ ] **L-08** Playlist/artist: replace unstable `keyExtractor` `` `${id}-${index}` `` (`playlist.tsx:479`, `artist.tsx:197`).
- [ ] **L-09** Artist error state has no retry (`artist.tsx:182-192`).

### S — Settings & onboarding

- [ ] **S-01** Extract the language/country grid (duplicated `setup.tsx:205-239` ↔ `settings.tsx:288-326`).
- [ ] **S-02** Make language/region/profile apply consistently (language is instant, profile needs Save).
- [ ] **S-03** Add `keyboardShouldPersistTaps` + `keyboardDismissMode` to the settings scroll view (`:272`) — first Save tap only dismisses the keyboard.
- [ ] **S-04** Add `.catch()` to `loadPreferences()` (`settings.tsx:92-106`) — failure currently looks like an empty profile.
- [ ] **S-05** Add an Appearance section: accent, motion (follow system), text size.
- [ ] **S-06** Fix the 48pt sleep-timer row that wraps its label (`:550-560`).
- [ ] **S-07** Onboarding: remove the fake 2-dot indicator or make it a real 3-step flow.
- [ ] **S-08** Onboarding: surface save failure (`setup.tsx:134-139` currently navigates home on error).
- [ ] **S-09** Onboarding: title the radio groups; enlarge the 40pt back button.
- [ ] **S-10** Onboarding: keyboard handling on Android (`setup.tsx:156-159` sets `behavior` to `undefined`).
- [ ] **S-11** `memory.tsx`: load failure must not render "Nothing saved yet" (`:30-42`); add retry.
- [ ] **S-12** `memory.tsx` + `persona.tsx`: add `KeyboardAvoidingView`.
- [ ] **S-13** `persona.tsx`: a load failure leaves a headerless "Loading..." forever (`:23-30`); add error + back.
- [ ] **S-14** `persona.tsx`: label both inputs, give Save a role, replace `Alert` with toast.
- [ ] **S-15** `cache.tsx`: 36pt clear buttons → 44pt; remove dev jargon ("Tab JS heap", entry counts) and the dead web-only block on native (`:82`).
- [ ] **S-16** `stats.tsx`: stop `runOnJS(setDisplay)` per frame for 3 counters (`:159-165`); hide the zeroed metric grid so it stops competing with the empty state (`:63`).
- [ ] **S-17** Autoplay is a chevron row that toggles in place (`settings.tsx:357`), reading as navigation. Use a `Switch` and drop the chevron.
- [ ] **S-18** Back/close silently discards an edited name and region (`settings.tsx:108`). Autosave, or warn on dirty state.
- [ ] **S-19** Settings omits AI entirely — API keys, Persona and Memory are reachable only through the chat drawer (`settings.tsx:387`). Add an AI card linking to all three.
- [ ] **S-20** Memory notes can only be deleted, never edited (`memory.tsx:163`). Make the card tap-to-edit.
- [ ] **S-21** `api-keys.tsx:820`: the second provider is reachable only by swiping or 6px dots with no visible names. Use labelled segmented tabs.
- [ ] **S-22** `api-keys.tsx:399`: the backup-key aside runs 11–12px text and 34px inputs. Trim the copy to body size and 44px fields.

### M — Motion

- [ ] **M-01** Central `useMotion()` wrapper gating navigation and enter/exit animations on reduced motion (only ~9 components honor it today).
- [ ] **M-02** Extract the welcome/setup entrance animation (duplicated verbatim in `index.tsx:88-112` + `setup.tsx:70-110`).
- [ ] **M-03** Unify the 320ms progress fill (`player.tsx:300`, `now-playing-bubble.tsx:73`, `hero-card.tsx:111`).
- [ ] **M-04** Replace 40 raw durations (140/150/200/650/700/720/1100/7000) with tokens.
- [ ] **M-05** Derive all stagger delays from `motion.stagger` (hardcoded 40/80/140/180 in `player.tsx:782-998`).

### A — Accessibility (cross-cutting)

- [ ] **A-01** Enforce 44×44 minimum across all controls (12 sub-44 targets identified).
- [ ] **A-02** Remove `allowFontScaling={false}` everywhere (`home.tsx` ×7, `model-picker.tsx:87`); replace fixed heights with `minHeight`.
- [ ] **A-03** Every icon-only control gets `accessibilityRole` + `accessibilityLabel` (currently 0 labels in `charts.tsx`, `lyrics.tsx`).
- [ ] **A-04** Announce async results: toasts, chat replies, lyric load, list load.
- [ ] **A-05** Add heading roles to all section titles.
- [ ] **A-06** Group radio fields with a group label in setup/settings.
- [ ] **A-07** Add accessibility state to disabled buttons (`accessibilityState={{disabled}}`).
- [ ] **A-08** Text-over-art minimum contrast policy; stop dimming whole rows.

### X — Platform, branding, config

- [ ] **X-01** Replace `splash-icon.png` (identical to `expo-logo.png`) with the Eeshara mark.
- [ ] **X-02** `animated-icon.tsx:41,114` renders the Expo logo — replace.
- [ ] **X-03** Align three darks: splash `#05101B`, adaptive icon `#000C26`, app bg `#0F0F23` → one token.
- [ ] **X-04** Splash `imageWidth: 76` → ~180 + `resizeMode: "contain"`.
- [ ] **X-05** Add `android.adaptiveIcon.monochromeImage`, iOS dark/tinted icon.
- [ ] **X-06** Add `androidStatusBar` / `androidNavigationBar` / `edgeToEdgeEnabled`; `expo-system-ui` is installed but never imported.
- [ ] **X-07** Delete leftover `assets/expo.icon/icon.json`.
- [ ] **X-08** Keep `orientation: "portrait"` and `supportsTablet: false` (confirmed scope), but verify no layout depends on landscape accidentally.
- [ ] **X-09** Font-load failure has no fallback (`_layout.tsx:98-100` renders an empty view forever).
- [ ] **X-10** Revisit `predictiveBackGestureEnabled: false` once navigation is native.

---

## 5. Confirmed bugs (fix regardless of design direction)

| ID | Bug | Fix |
|---|---|---|
| B-01 | `api-keys.tsx:633` `scrollEnabled={keyboardHeight > 0}` is inverted | always scrollable |
| B-02 | `api-keys.tsx:347-353` `tallestCard` ratchets upward forever | track max per mount, reset on layout |
| B-03 | `lyrics.tsx:44-51` converts any error into "no lyrics" | separate `error` from `empty`, add retry |
| B-04 | `queue.tsx:354-369` clears instantly | confirm or undo |
| B-05 | `index.tsx:70-86` treats a prefs read failure as a new user | fall through to home, log |
| B-06 | `api-keys.tsx:148-178,236-251` swallows read/save failures | surface error state |
| B-07 | `setup.tsx:134-139` navigates home even when save fails | block + show error |
| B-08 | `_layout.tsx` has no `+not-found` route | add one |

---

## 6. Out of scope

- `src/api/**` request/response logic, endpoints, retries, caching internals.
- Provider/model routing, prompt construction, tool calling.
- `src/state/**` business logic (only UI-facing additions like `PlayerSnapshot.isBuffering`).
- Backend, proxy, auth, storage keys.

UI-visible *contracts* may be extended additively (new fields the UI renders); nothing is removed.

---

## 7. Execution order

1. **F** — tokens, theme, primitives. Nothing else can be consistent until this lands.
2. **N** — navigation + shell. This is what deletes most of the bugs.
3. **C** — shared components consumed by every screen.
4. **H / P** — the two screens users spend all their time in.
5. **Q / L** — queue, library, files.
6. **S / U** — settings, onboarding, utility screens.
7. **M / A** — motion and accessibility pass across everything.
8. **X** — branding and platform config.

Each phase ends with `tsc --noEmit` + `expo lint` green and a runnable app.

---

## 8. Risks

- **`home.tsx` split is the riskiest step** — 2,540 lines of interleaved chat/search/files/library state. Mitigation: extract hooks first, move one tab at a time, keep the old file until each route is verified.
- **Native tabs are `unstable_`** — API may shift. Mitigation: isolate the tab layout in one file so a fallback to classic `Tabs` is a localized change.
- **`reactCompiler: true`** — avoid patterns that break memoization; existing code already documents lint constraints around synchronous setState in effects.
- **Token churn touches every file** — do it mechanically and verify with typecheck, not by hand-editing values.
