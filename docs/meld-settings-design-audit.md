# Meld → Eeshara: Settings, Integrations, Navigation & Design-System Audit

**Date:** 2026-11-07
**Target:** Eeshara (Expo SDK 57 / React Native, `src/`)
**Reference:** Meld / Metrolist Android app, `C:\Users\harsha\AppData\Local\Temp\opencode\meld\app\src\main\kotlin\com\metrolist\music`
**Nature:** Read-only audit. No app source was modified; this is the only file created.

Meld is a Material 3 Android YouTube Music client. Its value to Eeshara is not its visual language — it is the **information architecture, state handling, and row-level component contracts** it uses for a large settings surface. Everything below separates what transfers to iOS/Expo from what does not.

---

## 0. Executive summary

1. **Meld's settings hub is a router, not a form.** `SettingsScreen.kt` is six short groups of drill-in rows (~25 lines each); every real control lives on a dedicated sub-screen. Eeshara's `src/app/settings.tsx` is one 722-line route containing hub + profile form + playback + data + about. It works, but it cannot scale.
2. **The strongest transferable primitive is the grouped settings row** (`Material3SettingsGroup.kt`): icon tile + title + optional description + trailing control + badge/highlight/enabled, with the whole row acting as the control. Eeshara already draws this by hand twice (`Card` + `RowButton` in `settings.tsx`) and a third time as language/quality `languageCard` radios.
3. **Meld handles integration state better than most apps**: disconnected → login CTA; connected → identity header + logout; enable switch gated on login; sub-options revealed only when enabled; destructive changes confirmed; async failures shown inline. See `SpotifySettings.kt`, `LastFMSettings.kt`, `AccountSettings.kt`.
4. **Meld's weakest settings decision is discoverability**: there is no settings search, and Integrations is hidden one level inside the Account screen (`AccountSettings.kt:390-413`), not listed in the Settings hub. Do not copy that.
5. **Meld's player shell is the best structural idea for Eeshara**: mini-player and now-playing are the same three-anchor sheet (`BottomSheet.kt`, `MainActivity.kt`), so the transition is continuous, and predictive back collapses rather than dismisses. Eeshara already has the raw material (`now-playing-bubble.tsx` + modal `/player`) but not the continuity.

---

## 1. Settings information architecture

### 1.1 Meld's tree (every group and row)

`ui/screens/settings/SettingsScreen.kt`

| Group | Row | Destination / behavior |
|---|---|---|
| User Interface | Appearance | `settings/appearance` → `ThemeScreen.kt` |
| Player & Content | Player and audio | `settings/player` → `PlayerSettings.kt` |
| Player & Content | Content | `settings/content` → `ContentSettings.kt` |
| Player & Content | AI lyrics translation | `settings/ai` → `AiSettings.kt` |
| Android Auto *(only if Gearhead installed)* | Android Auto | `settings/android_auto` |
| Privacy & Security | Privacy | `settings/privacy` → `PrivacySettings.kt` |
| Storage & Data | Storage | `settings/storage` → `StorageSettings.kt` |
| Storage & Data | Backup & restore | `settings/backup_restore` → `BackupAndRestore.kt` |
| System & About | Default links *(Android 12+)* | Opens OS "open by default" settings |
| System & About | Updater *(build flag)* | `settings/updater` |
| System & About | Changelog | Opens global changelog bottom sheet |
| System & About | About | `settings/about` → `AboutScreen.kt` |
| System & About | New version available *(conditional)* | Badge + version description + download URL |
| System & About | Release notes card *(conditional)* | `ReleaseNotesCard()` below the group |

Notable: **Integrations is absent from this hub.** It is reached from `AccountSettings.kt:390-399` → `settings/integrations` → `IntegrationScreen.kt`, which lists exactly three rows: Discord, Last.fm, Spotify. That is a defensible Android choice (integrations are tied to the YouTube account) but a poor iOS choice (integrations usually belong in Settings).

**Sub-screen contents that matter to Eeshara**

- `PlayerSettings.kt`: ~30 preferences in five implicit blocks — audio quality, crossfade (enable → duration + gapless), normalization/loudness, queue behavior (autoplay, radio, persistent queue, shuffle, duplicates), playback edge cases (skip silence, pause on mute, resume on Bluetooth, stop on task clear), plus Sleep Timer (`SleepTimerDialog`).
- `ContentSettings.kt`: language, country/region, content filters.
- `PrivacySettings.kt`: three groups — Listen history (pause switch + clear), Search history (pause switch + clear), Misc (screenshot block, crash reporting). Every clear action is a `DefaultDialog` confirmation.
- `AiSettings.kt`: provider selection, keys, translation model.
- `DiscordSettings.kt`: rich-presence toggles, activity type, template fields, two optional buttons, status picker — a very deep integration config.
- `SponsorBlockSettings.kt`: category switches with per-category behavior.
- `AppearanceSettings.kt`: theme entry, player appearance, navigation, typography, now-playing layout, etc.

### 1.2 Grouping and row anatomy

`ui/component/Material3SettingsGroup.kt`

- Outer group is a rounded card; rows are clipped inside it with a smaller inner radius (24 dp outer / 6 dp inner shaping). Eeshara's equivalent should be `radius.lg` outer + `radius.sm` inner, or a single `radius.md` card with hairline separators — do not invent 6 dp.
- Each row: 40 dp icon tile, title, optional description, optional trailing content, optional badge (`showBadge`), optional highlight, `enabled` state. Row click and switch toggle are wired to the same action.
- Group spacing: 16 dp between groups (27 dp in `PrivacySettings.kt` — an inconsistency, not a rule).
- Two idioms coexist: the new `Material3SettingsGroup` / `Material3SettingsItem` and the older `Preference.kt` `PreferenceEntry` / `SwitchPreference` / `PreferenceGroupTitle`. Some integration screens still mix them. **Eeshara should ship exactly one row primitive and delete/never add a second.**
- `IntegrationCard.kt` is a near-duplicate of `Material3SettingsGroup` with slightly different padding. Duplication is the symptom to avoid.

### 1.3 Searchable settings

Meld has **no settings search** — no `SettingsSearch`, no query state, no index. With ~15 sub-screens and 100+ settings this is a real miss. For Eeshara, search is a differentiator and is feasible UI-first: a static registry of `{ id, title, keywords, route, section }`, a `SearchField`, and filtered `SettingsRow`s. Marked **IMPLEMENT NOW (UI-only)** until routes exist, **NEEDS STATE** once deep-linking into a sub-screen is required.

### 1.4 Theme options

`ui/screens/settings/ThemeScreen.kt` (portrait and landscape layouts in the same screen)

- Mode: dark / light / system / pure black, as four visual choice circles. Pure black has a **separate pure-black mini-player** toggle.
- Color: 20 static palettes plus dynamic seed from wallpaper (Material You), with animated selection and a live mockup preview.
- Layout adapts portrait vs landscape; the preview is the hero of the screen, not a settings list.
- Eeshara is dark-only with a fixed cyan/violet token set (`tokens.ts`). It cannot copy dynamic color, but it can copy the **pattern**: mode choice, accent choice, and a live preview card (mini-player + row + player controls) before committing.
- Do not copy Material You seed extraction; it does not exist on iOS and Expo cannot read Android wallpapers cross-platform.

### 1.5 Storage & cache

`ui/screens/settings/StorageSettings.kt`

- Cache size sliders with discrete steps (max cache size), not free numeric input.
- Usage vs device-total progress bars per category.
- Per-cache clear rows with confirmation dialogs; audio/downloads show item count + size.
- Eeshara has `/cache` and a cache screen, but `settings.tsx` only links to it ("Caches & memory"). There is no size breakdown or inline clear on the settings surface. The Meld pattern — *visible size, one clear action, confirm* — is directly portable.

### 1.6 Backup / export / import

`ui/screens/settings/BackupAndRestore.kt`

- Backup: account identity context, destination picker, progress.
- Restore: preview of contents + destructive confirmation before replacing.
- M3U / CSV import: column mapping step, progress, per-row error tolerance.
- Eeshara has `exportLibrary()` in `settings.tsx:253-288` — a `Share.share` of a JSON payload. There is **no import, no versioned file, no preview, no restore**. This is a top-tier gap for a local-first app: "your library stays on this device" is only credible if the user can move it off the device.

### 1.7 About / changelog

`ui/screens/settings/AboutScreen.kt`, `ChangelogScreen.kt`

- About: app identity, credit cards, community links, license/terms, version.
- Changelog: bottom sheet with markdown-lite rendering (headings, bullets, bold, links), FAB to jump to latest, grouped by version.
- Eeshara has a plain About card in `settings.tsx:533-558` with version, data-source copy, updates, and two terms links. No changelog, no credits, no licenses, no build/commit info.

### 1.8 Account surface

`ui/screens/settings/AccountSettings.kt`, `LoginScreen.kt`, `SpotifyLoginScreen.kt`

- Account is a full screen, not a settings sub-page: app name + close at top, identity chip (avatar, name, email/handle), then grouped rows.
- Logout is a two-path dialog: **Keep data** vs **Clear data** — the consequence is named in the buttons, not buried in body copy.
- Only two sync toggles ("Use login for browse", "YouTube sync") and both are `enabled = isLoggedIn`; the login row itself changes label/state.
- "Integrations" and "Settings" are rows inside Account, so Settings is reached *through* the account surface (the reverse of iOS expectations).
- Advanced token editor exposes raw cookies and data-sync IDs — powerful for power users, unacceptable as a normal account UI.
- Login screens are WebView/cookie flows (`SpotifyLoginScreen.kt`), with channel switching (`SwitchYouTubeChannel`) as a separate route.
- Eeshara has no account: the hero in `settings.tsx:332-342` shows the local name and the line "No account · nothing leaves this phone." That is a feature, not a missing screen. Any account work should preserve the local-first story and treat sync as opt-in.

### 1.9 What Eeshara's settings lacks (mapped to `src/app/settings.tsx`)

| Gap | Meld reference | Eeshara today |
|---|---|---|
| Grouped settings primitive | `Material3SettingsGroup.kt` | inline `Card` + `RowButton` (lines 60-111) |
| Dedicated sub-screens | `AppearanceSettings`, `PlayerSettings`, `StorageSettings`, `PrivacySettings` | one route; `/api-keys`, `/persona`, `/cache`, `/stats`, `/updates` already split |
| Settings search | *(absent in Meld too)* | absent |
| Theme/appearance screen | `ThemeScreen.kt` | dark-only; no screen |
| Storage size breakdown + clear-in-place | `StorageSettings.kt` | link to `/cache` |
| Backup/restore/import | `BackupAndRestore.kt` | share-only JSON export |
| Integrations section | `IntegrationScreen.kt` (hidden in Account) | none |
| Changelog | `ChangelogScreen.kt` | none |
| Toggle row with switch semantics | `Material3SettingsItem` + `Switch` | hand-rolled `RowButton role="switch"` |
| Radio-card group | M3 `EnumDialog` / chips | inline `languageCard` grid |
| Destructive zone | Privacy/Storage dialogs | danger-tinted `RowButton` + `confirm()` |
| About depth | `AboutScreen.kt` | version + terms only |

---

## 2. Integration settings pattern

### 2.1 The state machine Meld uses

`ui/screens/settings/integrations/SpotifySettings.kt`, `LastFMSettings.kt`, `AccountSettings.kt`

1. **Disconnected:** header row shows service name + "Connect" affordance. No sub-options are rendered.
2. **Login in progress:** inline loading state, button disabled, errors shown in-place (Last.fm) rather than as a toast.
3. **Connected:** identity header (avatar/name/@handle or username), status line, and a logout action. In `AccountSettings.kt` the logout dialog offers **two explicit outcomes**: "Keep data" vs "Clear data" — not a generic "Are you sure?".
4. **Enable switch:** the master toggle is gated on being connected (`enabled = isLoggedIn` in `AccountSettings.kt:343, 361`); sub-options are gated on the switch.
5. **Quality tiers:** the Spotify integration (including its Qobuz source settings) uses enum dialogs (`EnumDialog`) for quality, backend, and country. A row shows the current value as trailing text; tapping opens a radio list. No free-text quality field.
6. **Dependent options:** preload, endpoint overrides, scrobbling thresholds only appear when the parent feature is on.
7. **Health/status:** Spotify shows a backend health panel and endpoint overrides; failures are visible without leaving the screen.
8. **Destructive confirmation:** logout, clear cache, restore backup, reset all use a `DefaultDialog` with named cancel/confirm labels. Confirmation copy states the consequence, not "Are you sure?"

### 2.2 What to copy

- **Identity → status → controls** ordering. Users should see *who is connected* before *what it does*.
- **Gating**: disabled switch + explanation is better than a switch that silently fails.
- **Enum pickers instead of free text** for quality/region/backend.
- **Two-path logout** ("Keep downloads and playlists" / "Remove everything") — directly applicable to Eeshara's local profile and future account.
- **Inline error text**, not a toast that disappears.

### 2.3 What not to copy

- WebView/cookie-based login (`SpotifyLoginScreen.kt`, `LoginScreen.kt` parse cookies/tokens). App Store review and Expo both push toward `expo-auth-session` / `expo-web-browser` with PKCE and secure storage.
- Keeping integrations inside the Account sheet. On iOS, Settings → Integrations should be a first-class destination.
- Mixing deprecated `PreferenceEntry` and `Material3SettingsItem` in the same stack.
- Per-integration bespoke screens with duplicated row code (`IntegrationCard` vs `Material3SettingsGroup`).

---

## 3. Navigation shell

### 3.1 Meld

`ui/screens/Screens.kt`, `ui/screens/NavigationBuilder.kt`, `MainActivity.kt`, `ui/component/BottomSheet.kt`

- **Tabs:** four main destinations — Home, Search, Listen Together, Library. Settings is *not* a tab; it is reached from the account surface (`AccountSettings.kt` → `settings`).
- **Adaptive chrome:** bottom `NavigationBar` in portrait, `NavigationRail` in landscape/tablet. Default open tab is a preference.
- **Mini-player = collapsed state of the now-playing sheet.** `BottomSheetPlayer` has three anchors: dismissed, collapsed, expanded. One continuous surface, one drag gesture.
- **Nav bar reacts to the sheet:** it slides away based on sheet progress via `graphicsLayer` translation (no recomposition), so expanded now-playing owns the full screen.
- **Predictive back:** back from expanded collapses to collapsed; back from collapsed dismisses; `backToMain()` pops to a main route. Icon buttons also expose `onLongClick = backToMain`.
- **Deep links:** `handleDeepLinkIntent`, widget intents, and recognition intents route into the same navigator; `MainActivity` also handles notification/widget entry points.
- **Tab reselect** scrolls the current tab to top.
- **Search long-press** opens voice recognition; **home long-press (15 s)** opens the account dialog — an undiscoverable easter egg.

### 3.2 Eeshara

`src/app/_layout.tsx`, `src/app/(tabs)/_layout.tsx`, `src/components/now-playing-bubble.tsx`, `src/components/screen-header.tsx`, `src/components/animated-sheet.tsx`

- **Tabs:** five permanent `NativeTabs` — Home, Search, Chat, Files, Library. Opaque, never minimized, labeled. No Listen Together, no Settings tab.
- **Mini-player:** a floating `NowPlayingBubble` docked above the native tab bar on tab routes, and above the safe-area bottom on pushed routes (`TAB_ROUTES` / `HIDDEN_BUBBLE_ROUTES` in `_layout.tsx:114-125`). Gestures: drag up opens `/player`, drag down stops, horizontal swipe skips; explicit prev/play/next/close controls.
- **Now-playing:** a `presentation: 'modal'` route with `slide_from_bottom` (`_layout.tsx:158-161`), not the same surface as the bubble. The transition is a route push, so drag continuity is lost at the commit point.
- **Back:** `ScreenHeader` does `router.back()` else `router.replace('/home')`; only `settings.tsx` installs a hardware-back guard for dirty state. There is no global "back to root" gesture or long-press convention.
- **Deep links:** file-route based; the root layout declares no custom linking handlers. No widget/voice/notification deep-link handlers are declared there either.

### 3.3 Assessment

What Eeshara should borrow:

1. **Sheet-progress-driven chrome.** Hiding the tab bar/bubble as the player expands is the correct behavior; today the bubble simply disappears when `/player` is pushed, which reads as a cut.
2. **Tab reselect → scroll to top.** Cheap, expected on iOS.
3. **Back semantics that collapse before dismissing.** On iOS this maps to the sheet's detent, not Android predictive back.
4. **Deep-linkable player/queue/album/playlist routes.** Expo Router supports this; it is currently unused.

What Eeshara should not borrow:

- Nav bar sliding away on scroll (iOS tab bars stay; a disappearing tab bar breaks spatial consistency).
- 15-second long-press or long-press-only actions.
- Settings reached only through an account dialog.
- Android widget/voice-intent plumbing.

---

## 4. Design-system inventory and comparison

### 4.1 Meld component inventory (`ui/component/`)

| Component | File | Contract worth noting |
|---|---|---|
| Settings group | `Material3SettingsGroup.kt` | title + items; 24/6 dp shaping; `useLowContrast` variant |
| Integration card | `IntegrationCard.kt` | duplicate row card; icon + title + click |
| Legacy preference row | `Preference.kt` | `PreferenceEntry`, `SwitchPreference`, `PreferenceGroupTitle` |
| Dialog family | `Dialog.kt` | `DefaultDialog`, `ActionPromptDialog`, `ListDialog`, `InfoLabel`, `TextFieldDialog` (validation, maxLength, multi-field) |
| Bottom sheet | `BottomSheet.kt` | 3 anchors, progress, predictive back, nested scroll |
| Menu sheet | `BottomSheetMenu.kt` | modal list sheet with title/description |
| Bottom sheet page | `BottomSheetPage.kt` | full-height page inside a sheet |
| Icon button | `IconButton.kt` | 48 dp target, ripple, optional long-click |
| Chips row | `ChipsRow.kt` | horizontal filter chips |
| Sort header | `SortHeader.kt` | sort field + direction dropdown |
| Empty placeholder | `EmptyPlaceholder.kt` | icon + title + subtitle |
| Sliders | `PlayerSlider.kt`, `SquigglySlider.kt`, `WavySlider.kt` | custom player progress/sheets |
| Shimmer | `shimmer/ShimmerHost.kt` etc. | skeleton placeholders |
| New menu components | `NewMenuComponents.kt` | contextual track/album menus |

### 4.2 Eeshara inventory

`src/components/ui/` — only six exports (`index.ts`):

| Component | File | Variants / notes |
|---|---|---|
| `AppText` | `text.tsx` | variant + tone + mono |
| `Button` | `button.tsx` | primary/secondary/ghost/danger; md/lg |
| `Chip` | `chip.tsx` | 32 pt, selected state |
| `IconButton` | `icon-button.tsx` | active/disabled, hitSlop |
| `Screen` | `screen.tsx` | header/scroll/bottomPadding |
| `Surface` | `surface.tsx` | flat/outline/raised |

Adjacent app-level primitives: `PressableScale`, `ToastProvider`, `AnimatedSheet`, `ScreenHeader`, `NowPlayingBubble`, `TabScreen`, `useMiniPlayerInset`.

### 4.3 Token comparison

| Axis | Meld | Eeshara (`src/constants/tokens.ts`) | Verdict |
|---|---|---|---|
| Color | Material 3 `colorScheme`, dynamic seed, light/dark/pure-black | Fixed dark palette; semantic `colors.*` incl. `surface1-3`, `accent*`, `danger*`, `success*`, `warning*`, source badges | Eeshara is **stronger semantically**, narrower in range |
| Type | M3 typography roles | 17 roles with explicit lineHeight/tracking, display + body families | Eeshara stronger |
| Spacing | 16 dp gutters, ad-hoc 27 dp gaps | `xs…huge`, `gutter` | Eeshara stronger |
| Radius | 24/6 dp group shaping, M3 defaults | `xs…xl`, `md2`, `pill`, `progress`, `dot` | Missing a **nested-group radius**, otherwise stronger |
| Touch targets | 48 dp ripple buttons | `control.sm/md/lg/xl` (32/44/56/64) | Eeshara stronger on paper; row height token missing |
| Motion | Compose springs/tweens per screen | `motion`, `easings`, `springs` presets | Eeshara stronger |
| Elevation | M3 tonal elevation | `shadow.bubble/floating/art/cardGlow` | Eeshara stronger |
| Layout | `LocalPlayerAwareWindowInsets`, density | `layout.miniPlayer/tabBar/maxContentWidth` | Missing `layout.settingsRow`, `layout.groupGap` |
| Theming | Runtime color scheme object | Flat exported constants | **Structural gap**: no theme context / light scheme / runtime accent |

### 4.4 Concrete design-system gaps for Eeshara

**Components to add (names proposed):**

- `src/components/ui/settings-group.tsx` — `SettingsGroup` + `SettingsRow` (icon tile, title, description, trailing, badge, disabled, destructive, onPress).
- `src/components/ui/toggle-row.tsx` — or `SettingsRow` with `role="switch"` + a real `Switch`; never a fake row.
- `src/components/ui/segmented-control.tsx` — 2–4 options; replaces the inline `languageCard` grid.
- `src/components/ui/radio-list.tsx` (or sheet) — enum picker for quality/backend/region.
- `src/components/ui/slider.tsx` — stepped slider with value label + min/max captions.
- `src/components/ui/confirm-sheet.tsx` — titled, body, named confirm/cancel, destructive variant; wraps `confirm.ts` for native and provides a sheet for in-app consistency.
- `src/components/ui/action-sheet.tsx` — list of actions with icons, destructive item, cancel.
- `src/components/ui/empty-state.tsx` — icon + title + body + optional action.
- `src/components/ui/skeleton.tsx` — shimmer block using `colors.shimmer` + `motion.skeleton`.
- `src/components/ui/badge.tsx` — count/status pill using `accentFaint`/`dangerSoft`.
- `src/components/ui/search-field.tsx` — settings/search filter input.
- `src/components/ui/progress-bar.tsx` — 2.5 pt track (`radius.progress`) with determinate value.
- `src/components/ui/form-field.tsx` — label + input + hint + error (profile name, API keys, endpoints).
- `src/components/ui/section-header.tsx` — overline + optional action.

**Tokens to add:**

- `radius.group` (24) and `radius.groupInner` (12) — or document `radius.lg` + `radius.sm` as the pair.
- `layout.settingsRow` (56) and `layout.groupGap` (16).
- `control.list` (56) alias if a named row height is preferred over `layout`.
- `colors.switchTrackOff` (explicit, rather than reusing `surface3`).
- `colors.dangerInk` for text on a danger fill (currently `onAccent` only).
- `type.settingsTitle` only if `bodyMedium` proves insufficient — prefer reusing existing roles.
- `layers.sheet` exists; add `layers.modal` only if a second overlay tier appears.
- A `theme` object (mode, accent, scheme) is **NEEDS STATE**, not a token-only change.

---

## 5. Recommendations by area

Tags: **IMPLEMENT NOW** = UI only, no new persisted state; **NEEDS STATE** = requires storage/state/API; **NOT APPLICABLE** = Android/Material-specific.

### 5.1 Settings IA

1. **IMPLEMENT NOW** — Extract `SettingsGroup` + `SettingsRow` from the inline `Card`/`RowButton` in `src/app/settings.tsx:60-111`; convert all five cards to it. This is the single highest-leverage change in the audit.
2. **IMPLEMENT NOW** — Split the hub from the profile form: keep `settings.tsx` as a short router (Profile, Playback, Assistant, Data, About) and move profile editing to `settings/profile.tsx`. The current screen mixes a 60-line form with navigation rows.
3. **IMPLEMENT NOW** — Add a static settings registry + search field at the top of the hub. Filter rows by title/keywords; show a "No settings found" empty state. No persistence needed.
4. **NEEDS STATE** — Add a real backup/restore flow: versioned JSON file, `expo-document-picker` / `expo-file-system`, preview screen, destructive restore confirmation. Replace share-only export (`settings.tsx:253-288`).
5. **NEEDS STATE** — Add a storage summary to the hub (used / available, "Clear cache" with confirmation) instead of only linking to `/cache`.

### 5.2 Account

1. **IMPLEMENT NOW** — Keep the local-first hero, but make the status explicit: a `SettingsRow` reading "Local profile · on this device" with an Edit action, rather than a subtitle that looks like a disclaimer. No sign-in should be implied.
2. **NEEDS STATE** — If sync is ever added, copy Meld's logout contract: identity header, then "Keep data" / "Clear data" as two named actions with consequences. Never a generic confirm.
3. **NEEDS STATE** — Keep secrets (AI keys, future OAuth tokens) behind a dedicated "Developer / Advanced" screen with `expo-secure-store`; never mirror `AccountSettings.kt`'s raw cookie/token editor on the main account surface.
4. **NOT APPLICABLE** — YouTube cookie login, channel switching, WebView token scraping, account-as-settings-hub.

### 5.3 Theme & appearance

1. **IMPLEMENT NOW** — Add an Appearance screen shell with a live preview card (mini-player + one settings row + player controls) and three mode choices. The preview is what makes a theme screen feel finished; Meld's `ThemeScreen.kt` is built around it.
2. **NEEDS STATE** — Persist mode (`dark` / `system`, later `pure black`) and accent choice through a theme provider; keep `colors` as the default scheme and resolve variants from tokens, not per-screen hex.
3. **IMPLEMENT NOW** — Add a "Reduce motion" row and honor `useReducedMotion` consistently; Meld's motion is Compose-native, Eeshara's must be a user preference.
4. **NOT APPLICABLE** — Dynamic color from wallpaper, 20 Material palettes, launcher icon theming, dynamic pure-black mini-player (offer one pure-black background instead).

### 5.4 Integrations

1. **IMPLEMENT NOW** — Add the `SettingsRow` connected/disconnected layout and an `Integrations` section in Settings (not hidden in Profile). Show service name, status ("Not connected" / username), and chevron.
2. **NEEDS STATE** — Build Spotify/Last.fm screens around the four states: disconnected → connecting → connected → error. Gate sub-toggles on connection; confirm logout with "Keep data" / "Clear data".
3. **NEEDS STATE** — Use `expo-auth-session` + PKCE + `expo-secure-store`; no WebView cookie scraping. Show auth errors inline, not as a toast.
4. **IMPLEMENT NOW** — Add enum pickers (`RadioList` in an `AnimatedSheet`) for quality tiers and regions; replace free-text/unnamed choices.
5. **NOT APPLICABLE** — Discord RPC, Android Auto, Qobuz endpoint overrides, backend health panel.

### 5.5 Navigation shell

1. **IMPLEMENT NOW** — Keep `NativeTabs` and add tab-reselect → scroll-to-top via a small per-tab ref/context. Five tabs is already at the iOS limit; do not add Settings or Listen Together as a sixth.
2. **NEEDS STATE** — Make `/player` continuous with the bubble: track drag offset in shared state and animate the modal from the bubble's position (or move the expanded player into a sheet at the root). The current `slide_from_bottom` cut (`_layout.tsx:158-161`) is the main motion discontinuity.
3. **NEEDS STATE** — Hide/dim the tab bar and bubble based on player sheet progress rather than route membership (`_layout.tsx:114-125`), so the chrome leaves in sync with the gesture.
4. **IMPLEMENT NOW** — Add a global back-to-root affordance in `ScreenHeader` (long-press or a "Home" action) without copying Meld's 15-second hidden gesture. Visible, labeled, optional.
5. **NEEDS STATE** — Declare deep-link routes for `player`, `queue`, `album/[id]`, `playlist/[id]` so notifications/share links can land in the right stack.

### 5.6 Design system

1. **IMPLEMENT NOW** — Ship the missing primitives listed in §4.4 in this order: `SettingsGroup/SettingsRow`, `ToggleRow`, `SegmentedControl`, `RadioList`, `FormField`, `ConfirmSheet`, `EmptyState`, `Skeleton`, `ProgressBar`, `Badge`, `SearchField`, `SectionHeader`.
2. **IMPLEMENT NOW** — Add `radius.group`, `radius.groupInner`, `layout.settingsRow`, `layout.groupGap`, `colors.switchTrackOff` to `tokens.ts`; document the row recipe in the file header.
3. **IMPLEMENT NOW** — Delete the inline `languageCard`/`rowButton`/`input` styles in `settings.tsx` once primitives land; no screen should define its own settings row.
4. **NEEDS STATE** — Introduce a theme provider (`mode`, `accent`, resolved `colors`) so Appearance is real. Until then, keep `colors` as the single dark scheme and avoid forking it.
5. **NOT APPLICABLE** — Material ripple/elevation, dynamic color extraction, density/fontScale hacks, `EnumDialog` as a Material component (reimplement as a sheet).

---

## 6. Ranked top 15 for Eeshara

Ranked by impact ÷ effort, with dependencies.

| # | Recommendation | Where | Effort | Dependency |
|---|---|---|---|---|
| 1 | `SettingsGroup` + `SettingsRow` primitives; convert existing cards | `src/components/ui/settings-group.tsx`, `src/app/settings.tsx` | S | none |
| 2 | Settings search + static registry | `settings.tsx`, `src/constants/settings-index.ts` | M | #1 |
| 3 | Split settings hub from profile form into sub-routes | `src/app/settings/` | M | #1 |
| 4 | Toggle row with real switch semantics + disabled gating | `src/components/ui/toggle-row.tsx` | S | #1 |
| 5 | Confirm sheet primitive (named actions, destructive variant) | `src/components/ui/confirm-sheet.tsx` | S | none |
| 6 | Appearance screen skeleton: mode + accent + live preview | `src/app/settings/appearance.tsx` | M | theme state |
| 7 | Storage screen: size breakdown, stepped cache slider, clear-in-place | `src/app/settings/storage.tsx` | M | cache size state |
| 8 | Integrations section + connected/disconnected row pattern | `src/app/settings/integrations.tsx` | M | #1, auth state |
| 9 | Backup/restore/import with preview and versioned file | `src/app/settings/backup.tsx` | L | file picker, schema |
| 10 | Changelog + richer About (credits, licenses, build info) | `src/app/settings/about.tsx` | S | static content |
| 11 | Enum picker sheet for quality/region/backend | `src/components/ui/radio-list.tsx` | S | #1 |
| 12 | Player continuity: bubble → expanded sheet (position-aware) | `src/app/player.tsx`, `now-playing-bubble.tsx` | L | player state |
| 13 | Chrome hides with sheet progress, not route membership | `src/app/_layout.tsx` | M | #12 |
| 14 | Tab reselect → scroll to top | `src/app/(tabs)/_layout.tsx`, tab screens | S | per-tab refs |
| 15 | Deep links for player/queue/album/playlist | `app.json` linking / route files | M | route params |

---

## 7. Design-system gaps (exact naming)

**Missing components in `src/components/ui/index.ts`:**

`SettingsGroup`, `SettingsRow`, `ToggleRow`, `SegmentedControl`, `RadioList`, `FormField`, `ConfirmSheet`, `ActionSheet`, `EmptyState`, `Skeleton`, `ProgressBar`, `Badge`, `SearchField`, `SectionHeader`, `Stepper`/`Slider`, `StatusDot`.

**Missing tokens in `src/constants/tokens.ts`:**

- `radius.group = 24`, `radius.groupInner = 12`
- `layout.settingsRow = 56`, `layout.groupGap = 16`
- `colors.switchTrackOff`
- `colors.dangerInk`
- `theme` / `scheme` object (mode + resolved palette) — structural, not a constant
- `type.*` is sufficient; do not add a settings-specific type role

**Duplication to remove after primitives land:**

- `settings.tsx` `RowButton` (lines 71-111), `Card` (60-69), `languageCard` (642-666), `input` (627-636), `save` (667-681)
- Any future second "settings card" component — `IntegrationCard.kt` is the cautionary example

---

## 8. Meld patterns to skip on iOS/Expo

| Pattern | Why skip |
|---|---|
| Material 3 dynamic color / wallpaper seed | No iOS equivalent; Expo cannot read wallpapers cross-platform |
| Pure Material ripple, tonal elevation, 48 dp icon buttons | Fights iOS press/scale conventions; Eeshara already has `PressableScale` + `springs.press` |
| Dynamic launcher icon / Android widgets | Platform-specific; not Expo-friendly without config plugins |
| Android Auto conditional section | Not applicable |
| Updater APK download flow | iOS has no sideload path; use App Store / EAS Update |
| Default-links (`ACTION_APP_OPEN_BY_DEFAULT_SETTINGS`) intent | Android-only OS screen |
| WebView/cookie login (YouTube, Spotify) | App Store risk, fragile, no secure storage story; use OAuth + PKCE + `expo-secure-store` |
| 15-second home long-press → account | Undiscoverable, inaccessible; no visual affordance |
| Long-press back icon → pop to main | Hidden gesture; use a visible Home action if needed |
| Nav bar sliding away on scroll | Breaks iOS spatial consistency; native tab bars persist |
| Settings reached only through account dialog | iOS users expect Settings as a destination; keep it in the hub |
| Landscape NavigationRail / density scaling | Not needed for phone-first Expo app; revisit for iPad only with a real sidebar |
| Two coexisting row idioms (`Preference` + `Material3SettingsGroup`) | Guarantees visual drift; ship one primitive |
| Toasts for destructive/async errors | Use inline errors + confirm sheets; reserve toast for success |

---

## 9. Source index

**Meld (read):** `ui/screens/settings/{SettingsScreen, ThemeScreen, AboutScreen, ChangelogScreen, AppearanceSettings, AccountSettings, PrivacySettings, PlayerSettings, StorageSettings, BackupAndRestore}.kt`; `ui/screens/settings/integrations/{IntegrationScreen, SpotifySettings, SpotifyPreloadScreen, LastFMSettings}.kt`; `ui/screens/{NavigationBuilder, Screens, MainActivity, ListenTogetherScreen}.kt`; `ui/component/{Material3SettingsGroup, IntegrationCard, Preference, Dialog, BottomSheet, BottomSheetMenu, BottomSheetPage, IconButton, ChipsRow, SortHeader, EmptyPlaceholder, PlayerSlider, SquigglySlider, WavySlider, NewMenuComponents}.kt`; `ui/component/shimmer/`; `constants/PreferenceKeys.kt`.

**Eeshara (read):** `src/constants/tokens.ts`; `src/components/ui/{index, text, button, chip, icon-button, screen, surface}.tsx`; `src/components/{now-playing-bubble, screen-header, animated-sheet, toast, pressable-scale}.tsx`; `src/app/{_layout, settings}.tsx`; `src/app/(tabs)/_layout.tsx`; `src/utils/confirm.ts`.
