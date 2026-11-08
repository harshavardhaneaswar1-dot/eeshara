# Meld × Eeshara — Menus, Context Actions, Selection, Dialogs & Interaction Audit

**Scope.** Read-only audit of Meld (Android/Compose YouTube Music client, `FrancescoGrazioso/Meld`, shallow clone at `C:\Users\harsha\AppData\Local\Temp\opencode\meld`). Files read: all of `ui/menu/`, the menu/sheet/dialog primitives in `ui/component/`, `ui/player/Queue.kt` + `Player.kt`, and representative `ui/screens/` (LocalPlaylist, SpotifyPlaylist, History, Library, Album/Artist). Evidence is cited by Meld file name; Eeshara mappings target `src/components/`, `src/app/`, `src/state/`, `src/constants/tokens.ts`.

**Verdict.** Meld's interaction language is unusually coherent for a music client: *one hosted bottom sheet serves every context menu*, menus are split into a 3-up action grid plus grouped card lists, and multi-select is a repeatable screen-level mode. The weak spots are also instructive: selection state is copy-pasted per screen, destructive bulk actions skip confirmation/undo, swipe gestures have no accessibility equivalent, and transient feedback is split between Toast and Snackbar. Eeshara already has the right foundations (anchored `TrackMenuButton`, `AnimatedSheet`, `PressableScale`, action-less `ToastProvider`, swipeable `QueueRow`, drag-sort queue). Most wins below are UI-only or one small state hook, not architectural rewrites.

---

## 1. Reusable interaction pattern catalogue

### P1 — Hosted menu system (`LocalMenuState`)
| | |
|---|---|
| **Trigger** | Any row kebab, long-press, or collection header overflow calls `menuState.show { SongMenu(...) }`. |
| **Shows** | A full-height `ModalBottomSheet` (`BottomSheetMenu`, 40×4dp handle, 20dp horizontal padding) hosting arbitrary Composable menu content. |
| **Behaviour** | Only one menu exists app-wide; `show` swaps content, `dismiss` hides. `AnimatedBottomSheet` keeps the last content while the hide animation runs, so the sheet does not blank out. Dismiss clears keyboard focus. |
| **Accessibility** | Compose `Dialog`/`ModalBottomSheet` semantics trap focus and expose dismiss. Long-press entry has no visible affordance and no custom action on the row. |
| **Eeshara** | `src/components/track-menu-button.tsx` is an anchored popover, not a sheet; `src/components/animated-sheet.tsx` is the matching sheet. Adopt a `MenuHost`/context so nested surfaces can call one presenter. UI-only host + small context. |

### P2 — Two-tier action sheet (grid + grouped list)
`SongMenu.kt`, `PlaylistMenu.kt`, `AlbumMenu.kt`, `SelectionSongsMenu.kt`, `QueueMenu.kt` all repeat the same skeleton: a `NewActionGrid` (3-up, icon + 2-line marquee label, 16dp radius cards) for the 2–4 primary verbs, then `Material3MenuGroup` cards for the long tail.

- Group card geometry (`Menu.kt`): first item rounded top 24dp / bottom 6dp, middle 6dp, last 6/24dp; 4dp gaps; `surfaceVariant` at 30% alpha; no elevation; 20dp horizontal / 16dp vertical padding.
- Every row is icon + title + optional one-line description in `bodyMedium`/`onSurfaceVariant`; the description is where the product teaches behaviour ("Plays after the current song").
- Grid is capped at 3 columns and drops to 2 for guests in `SongMenu.kt`; "Share" is always in the grid, "Delete" never is.
- Primary verbs per surface: song → Edit, Add to playlist, Share; playlist → Play, Shuffle, Share; album → Play, Shuffle, Share; selection → Play, Shuffle, Add to playlist.

**Eeshara:** `TrackMenuButton` has flat 46dp rows only. Add `description`, `section`, `tone`, and an optional `grid` block to `MenuOption`; render through `AnimatedSheet`. UI-only, S–M.

### P3 — Nested "page" sheet for details
`BottomSheetPage.kt` is a second host, visually identical but with a 32×4dp handle and 16dp padding. Menus dismiss and then call `bottomSheetPageState.show { ShowMediaInfo(id) }` (`SongMenu.kt`), giving a full-height detail page without leaving the current screen. `Player.kt`/`Queue.kt` also use it for track details. It does *not* try to stack two sheets at once.

**Eeshara:** one `AnimatedSheet` can't present another `Modal` reliably on iOS. Adopt a single sheet *stack* inside one Modal host (`src/components/animated-sheet.tsx` gains `push/pop` layers), or accept replace-content navigation. New state, M.

### P4 — Long-press → context menu everywhere
`combinedClickable(onClick, onLongClick)` is the default row contract in `Items.kt`, `Library.kt`, `HistoryScreen.kt`, `LocalPlaylistScreen.kt`, `Queue.kt`, `ArtistScreen.kt`, `YouTubeBrowseScreen.kt`. Rows additionally carry a visible kebab; long-press is a shortcut, never the only path.

**Eeshara:** `TrackRow` has no `onLongPress`; only the kebab opens the menu. `PressableScale` already supports `onLongPress`/`delayLongPress`. UI-only, S.

### P5 — Selection mode (screen-level multi-select)
Documented in §3. In short: long-press enters, tick + checkbox appears, top bar becomes "N selected" with close/select-all/overflow, back exits, bulk verbs live in `SelectionSongMenu` inside the same sheet host.

### P6 — Destructive confirmation dialogs
`Dialog.kt` `DefaultDialog`: custom `Dialog` (platform width off) → `Surface` using `AlertDialogDefaults` shape/colour/tonal elevation, 24dp padding, optional centred icon, centred title only when an icon exists, `FlowRow` end-aligned text buttons.

Canonical destructive copy is `Cancel` + `OK` (`PlaylistMenu.kt`, `LocalPlaylistScreen.kt`, `SelectionSongsMenu.kt`) with the icon tinted `colorScheme.error` for delete-uploaded. The confirm label is *not* consistently red; only the icon is. `SongMenu.kt` disables both buttons and swaps the confirm label for a 16dp `CircularProgressIndicator` while deleting. `SelectionSongsMenu.kt` replaces the buttons with `LinearProgressIndicator` + "x of y" while bulk-deleting.

Anti-pattern to avoid: `SelectionSongMenu` "Delete" removes songs from a playlist with **no confirm and no undo**, and queue multi-delete is also immediate.

**Eeshara:** `src/utils/confirm.ts` uses the OS alert (correct for web fallback, but visually off-brand and only 2 actions). Add a themed 2–3 action confirm sheet for in-app flows, keep the native helper for interruption-critical destructive actions outside the app chrome. UI-only, S–M.

### P7 — In-dialog text input
`TextFieldDialog` (`Dialog.kt`): autofocus after a 300ms delay, IME Done submits, multi-field support, max-length counter that turns `error` at the limit, OK disabled for empty input, optional extra content. `ListDialog` wraps a `LazyColumn` with `imePadding()` and fixed vertical padding.

**Eeshara:** `playlist-picker-sheet.tsx` has an inline `TextInput` + Create button but no validation/counter/autofocus. Adopt the conventions inside the sheet. UI-only, S.

### P8 — Non-dismissible progress dialog
`LoadingScreen.kt`: `Dialog` with `dismissOnBackPress=false`, `dismissOnClickOutside=false`, 90% width, 28dp radius, wavy determinate `LinearWavyProgressIndicator`, percent, optional title, optional Cancel. Used for imports/download batches.

**Eeshara:** `src/components/files/file-loading-skeleton.tsx` covers passive loading; no blocking progress pattern. Add only where the action cannot be cancelled (playlist import). UI-only, S.

### P9 — Playlist picker with duplicate handling
`AddToPlaylistDialog.kt`:
1. "Create playlist" button at the top, press-scale `spring(dampingRatio = MediumBouncy)` animation.
2. Sort `FilterChip` row (create date / name / song count / last updated) + asc/desc icon toggle whose background animates colour.
3. Rows tint `primaryContainer` at 45% when the song is already in that playlist; tapping such a row opens a 3-action dialog: **Skip duplicates / Add anyway / Cancel**.
4. Empty/one-item states are handled by the same list; no separate screen.

**Eeshara:** `playlist-picker-sheet.tsx` refuses duplicates with a toast ("Already in that playlist") and has no sort. Upgrade: saved playlists already expose `isTrackInPlaylist`; sorting is local. UI-only + a 3-action confirm, S–M.

### P10 — Value steppers instead of sliders for precise playback settings
`PlayerMenu.kt` `ValueAdjuster`: icon + minus IconButton + fixed 80dp value text + plus IconButton, disabled at bounds. Used by `SpeedDialog` and `TempoPitchDialog`, which are wide `AlertDialog`s with **Reset** (left) and **OK** (right); changes apply live, so dismissal keeps the value. For continuous settings, `SettingsSleepTimerDialog.kt` uses `SegmentedButton` groups with `AnimatedVisibility(expandVertically + fadeIn, spring MediumBouncy)` for conditional panels; the player uses `Slider`/`WavySlider`/`VolumeSlider` with custom tracks (`PlayerSlider.kt`).

**Eeshara:** `src/components/sleep-timer-sheet.tsx` exists. Adopt the stepper for playback speed instead of a raw slider; adopt segmented control for mode switches. UI-only, S.

### P11 — Transient feedback: Toast by default, Snackbar only for Undo
Meld is inconsistent. `Toast` is the default confirmation (download remove, export success, refetch, episode errors) in almost every menu. `Snackbar` appears in only four places: queue swipe removal with Undo (`Queue.kt`), Spotify-playlist swipe removal with Undo (`SpotifyPlaylistScreen.kt`), a settings "yeah" action (`AboutScreen.kt`), and an error surface (`SpotifyPlaylistScreen.kt`, `LocalPlaylistScreen.kt`). The Undo implementation removes immediately, shows `SnackbarDuration.Short`, and re-adds at the original index on `SnackbarResult.ActionPerformed`.

**Eeshara:** `ToastProvider` has no action. Extend it to `{ message, actionLabel?, onAction?, duration }` and route removals through it. This is the single highest-value small change. UI-only, S.

### P12 — Swipe gestures (three distinct uses)
| Gesture | File | Behaviour | Notes |
|---|---|---|---|
| Queue row swipe either direction | `ui/player/Queue.kt`, `queue-row.tsx` in Eeshara | Removes immediately at `WillOpen`; Undo snackbar restores at old index; only upcoming rows are swipeable; hidden when queue is "locked". | `processedDismiss` guard prevents double fire. No a11y fallback in Meld. |
| Playlist row swipe | `LocalPlaylistScreen.kt` (opt-in `SwipeToRemoveSongKey`), `SpotifyPlaylistScreen.kt` | Removes from playlist; Spotify version offers Undo, local version does not. Disabled while selecting/locked/searching. | Inconsistent undo is a bug, not a pattern. |
| Track row swipe | `Items.kt` `SwipeToSongBox` | Right = Play next, left = Add to queue, 300px threshold, coloured reveal + icon, Toast confirmation, 300ms tween reset. | No labels until dragging, no screen-reader path; opt-in preference `SwipeToSongKey`. |

**Eeshara:** `QueueRow` already has `ReanimatedSwipeable` + custom `accessibilityActions`; keep that and add Undo. Do not copy Meld's horizontal track swipe without labels and a11y actions.

### P13 — Drag reorder with a persistent lock
`LocalPlaylistScreen.kt`, `Queue.kt`: `ReorderableItem` + `draggableHandle()` on an explicit grip; `rememberPreference(PlaylistEditLockKey/QueueEditLockKey)` persists the lock. Reorder is only enabled in a specific sort mode (`CUSTOM`) and not while searching/selecting. Drag commits to DB and syncs remote order on release. Undo order is not offered.

**Eeshara:** `react-native-sortables` already powers `src/app/queue.tsx` with `customHandle`, `onDragStart={haptics.light}` and `onDragEnd={haptics.medium}`. Add the same lock affordance and haptics to `src/app/playlist.tsx` if/when reorder lands.

### P14 — Filter chips, sort header, sticky headers, pull-to-refresh
- `ChipsRow.kt`: horizontally scrolling `FilterChip`s, 16dp radius, no border, `surfaceContainer`; `ChoiceChipsRow` adds an `AssistChip` + `DropdownMenu` + `AnimatedContent` slide when the option family changes (`ChipsRow.kt`).
- `SortHeader.kt`: tappable sort label (primary colour, labelLarge) opens a `DropdownMenu` whose items show radio-check trailing icons; a separate 32dp asc/desc toggle sits beside it; direction is hidden for CUSTOM sort.
- `HistoryScreen.kt`: `stickyHeader { NavigationTitle(...) }` for date sections and remote-history sections, with an opaque background so rows scroll under it.
- Pull-to-refresh only on network-backed lists (`HomeScreen.kt`, `SpotifyPlaylistScreen.kt`, `SpotifyLikedSongsScreen.kt`, `LibraryPodcastsScreen.kt`, `LibraryMixScreen.kt`, `AutoPlaylistScreen.kt`), never on local DB lists.
- Empty state (`EmptyPlaceholder.kt`): 64dp tinted icon + `bodyLarge` centred line. Loading: shimmer placeholders in `ui/component/shimmer/`.
- `HideOnScrollFAB.kt`: FAB slides in only when scrolling up, out when scrolling down; used for the recognition mic.

**Eeshara:** `src/components/ui/chip.tsx` exists (selected state), `empty-block.tsx` exists, `SectionHead` exists. Missing: sort header with radio menu, sticky date headers in history, pull-to-refresh on remote shelves. UI-only, S–M.

### P15 — Playing/active indication
`PlayingIndicator.kt`: three 4dp bars animate random heights every 50ms; `PlayingIndicatorBox` fades in/out over 500ms and shows a play glyph when paused. `Items.kt` badges (liked, explicit, in-library, downloaded) sit inline before the artist/time line at 18dp; `ItemThumbnail` overlays the indicator.

**Eeshara:** no animated playing indicator; current row is an accent card (`queue-row.tsx`). Add a 3-bar indicator to `TrackRow`/`QueueRow` artwork and badge row. UI-only, S.

### P16 — Player sheet as a three-anchor surface
`ui/component/BottomSheet.kt`: custom draggable sheet with dismissed/collapsed/expanded anchors, corner radius only when collapsed, background alpha interpolated with progress, `PredictiveBackHandler` collapsing with the gesture, nested-scroll handoff that collapses when the inner list is at the top, fling threshold 250, springs `StiffnessMediumLow / NoBouncy`. `Queue.kt` adds a peek bar with shuffle/repeat/collapse and a `SnackbarHost` that sits above the peek height.

**Eeshara:** `src/app/player.tsx` is a route and `now-playing-bubble` is the anchor; `AnimatedSheet` is modal, not persistent. Adopting the three-anchor surface is a larger refactor. Skip for now; take the predictive collapse and peek-bar details only if the player becomes a sheet.

### P17 — Long-press affordances on navigation
`AppNavigation.kt`: long-press Search opens voice search, long-press Home (15s hold) triggers an easter egg; the haptic fires at the long-press threshold. This is Android-only discoverability sugar.

**Eeshara:** skip the 15s hold; a long-press on the Search tab for voice search is a reasonable, discoverable equivalent if voice search exists.

### Accessibility notes (cross-cutting)
Meld's strengths: 48dp minimum interactive size (`IconButton.kt`), Material components provide focus traps and roles, textual confirmations, undo action in snackbars.
Meld's gaps to *not* copy: kebabs and checkboxes are declared with `contentDescription = null`; selected rows never expose `selected` state; swipe actions are invisible to TalkBack; long-press is the only entry to selection and is not announced; destructive icon-only actions lack labels.
Eeshara already does better (`accessibilityRole`, labels, `accessibilityState`, `accessibilityActions` in `queue-row.tsx`). Preserve that and add: `accessibilityState={{ selected }}` on selectable rows, `accessibilityActions` for swipe/shortcut verbs, and `accessibilityLiveRegion` on the action toast.

---

## 2. Track-row action inventory

### 2.1 Song / queue-row menus
`SongMenu.kt` is the richest surface; `YouTubeSongMenu.kt` is the online variant; `QueueMenu.kt` is the queue variant; `SelectionSongsMenu.kt` is the bulk variant.

| Action | SongMenu | YouTubeSongMenu | QueueMenu | SelectionSongMenu |
|---|:--:|:--:|:--:|:--:|
| Edit metadata (title/artists) | ✓ | — | — | — |
| Add to playlist | ✓ (grid) | ✓ (grid) | ✓ (grid) | ✓ (grid) |
| Share link | ✓ (grid) | ✓ (grid) | ✓ (grid) | — |
| Add to Spotify playlist | ✓ | ✓ | — | — |
| Play / Shuffle selection | — | — | — | ✓ (grid) |
| Start radio | ✓ | ✓ | ✓ | — |
| Play next | ✓ | ✓ | ✓ | ✓ |
| Add to queue | ✓ | ✓ | ✓ | ✓ |
| Shuffle to queue | — | — | — | ✓ |
| Pin / unpin Speed Dial | ✓ | ✓ | — | — |
| Add / remove from library | ✓ | ✓ | — | ✓ (bulk) |
| Save / remove episode for later | ✓ | ✓ | ✓ | — |
| Remove from history | ✓ (event) | ✓ | — | — |
| Remove from playlist | ✓ (playlist context) | — | — | ✓ (no confirm) |
| Remove from cache | ✓ | — | — | ✓ (optional) |
| Delete uploaded song(s) | ✓ | — | — | ✓ |
| Download / downloading / remove download | ✓ | ✓ | ✓ | ✓ |
| View artist | ✓ (picker if many) | ✓ | ✓ | — |
| View album / podcast | ✓ | ✓ | ✓ | — |
| Subscribe / unsubscribe podcast | ✓ | — | — | — |
| Suggest to host (Listen Together guest) | ✓ | ✓ | — | — |
| Refetch metadata | ✓ | ✓ | ✓ | — |
| Details / media info | ✓ | ✓ | ✓ | — |
| Change YouTube version (matching) | ✓ | — | — | — |
| Like all / dislike all | — | — | — | ✓ |
| Like / unlike single song | trailing heart | trailing heart | — | — |
| Delete selected queue items | — | — | — | ✓ (queue variant) |

Notable context logic in `SongMenu.kt`: "Add to library" becomes "Remove from library" based on DB state; episode rows swap library copy for "Save for later"/"Remove from saved" and album copy for "View podcast"/"Subscribe"; download row becomes a spinner while queued; "View artist" opens a picker `ListDialog` when a track has multiple artists; the refetch icon rotates 800ms via `animateFloatAsState`.

### 2.2 Album / artist / playlist row menus
| Surface | Actions (in order) |
|---|---|
| **Album** (`AlbumMenu.kt`) | **Play, Shuffle, Share** (grid); Play next; Add to queue; Add to playlist; Pin/Unpin Speed Dial; Download / Downloading / Remove download; Export playlist; View artist; Refetch; (already-in-playlist `ListDialog` for the Add path). |
| **Artist** (`ArtistMenu.kt`) | **Play, Shuffle, Pin/Unpin, Share** (grid); Subscribe / Subscribed. Only five verbs — proves the pattern scales down. |
| **Playlist** (`PlaylistMenu.kt`) | **Play, Shuffle, Share** (grid); Start radio; Play next; Add to queue; Edit; Pin/Unpin; Download; Export; Delete; Share (group). |
| **Playlist screen** (`PlaylistScreenMenus.kt`) | Local: Remove download/Downloading/Download; Edit; Sync; Add to queue; Share; Export; Delete. Auto: download; add to queue; export. Top: download; add to queue. Cache: remove download/downloading/download. |
| **Queue** (`QueueMenu.kt`) | Start radio; Add to playlist; Share; Play next; Add to queue; download; View artist; View album; Refetch; Details. |
| **Selection** (`SelectionSongsMenu.kt`) | See table above; destructive bulk delete is immediate. |

**Eeshara gap:** only track rows have menus. `src/app/playlist.tsx` playlist rows and `library-tab.tsx` playlist cards expose open/remove via small hints, and albums/artists have no overflow at all. A shared `CollectionMenuButton` would close this.

---

## 3. Selection mode behaviour

### Entry
- Long-press a row: fire `HapticFeedbackType.LongPress`, set `inSelectMode = true`, select that row, remember it as the range anchor (`LocalPlaylistScreen.kt`, `Queue.kt`, `ArtistAlbumsScreen.kt`, `HistoryScreen.kt`, `AlbumScreen.kt`). No checkboxes are visible before entry.
- In selection mode, a normal tap toggles the row instead of playing/navigating.
- A long-press while already selecting extends selection from the anchor to the pressed row (range select) — implemented in `LocalPlaylistScreen.kt` lines 680–698. This is the best detail in the whole mode and is missing from most apps.

### App bar
- Navigation icon becomes **close** (`onExitSelectionMode`).
- Title becomes a plural `N selected` (`plurals.n_selected`) in `LocalPlaylistScreen.kt`; `Queue.kt` uses the same string inside an `AnimatedVisibility` row with `fadeIn + expandVertically`.
- Actions: a tri-state **select-all checkbox** (checked when count == list size), and an overflow kebab that opens `SelectionSongMenu` (disabled at count 0).
- In the queue, the header replaces the title/count row rather than overlaying it; the peek bar remains.

### Rows
- Trailing `Checkbox` replaces the kebab and drag handle in `SongListItem`.
- Selected rows use `isSelected` to tint the thumbnail/container (the Material `ListItem` selected state); no full-row accent bar. Queue uses the checkbox only; current-playing highlight persists.
- `Queue.kt` keeps selection in `rememberSaveable` with a `listSaver` of media IDs, so rotation/process recreation keeps ticks. Playlist screens keep map IDs and prune IDs that disappear from the DB (`LaunchedEffect(songs)`).

### Bulk actions
`SelectionSongMenu` = Play / Shuffle / Add to playlist grid, then Play next, Shuffle-to-queue, Add to queue, Add/remove library, Download/remove download, Remove cache, Like all/Dislike all, Delete from playlist, Delete uploaded. `SelectionMediaMetadataMenu` (queue) = Delete selected, Play, Shuffle, Add to queue, Add to playlist, Like all, Download/remove. Every action calls `clearAction()` (exit selection) after applying. The menu is presented in the same global sheet host.

### Exit
- `BackHandler` exits (Android hardware back). Close icon exits. Every bulk command exits. Removing the last selected item does **not** auto-exit in playlists; Meld requires back/close. (Lyrics selection does auto-exit when empty — `LyricsComponents.kt`.)
- No persistent "action mode" system state: each screen owns `inSelectMode`, `selection`, and an anchor. The duplication is the main maintenance cost.

**Eeshara adoption:** no selection mode exists today. Add a `useTrackSelection` hook (`src/hooks/use-track-selection.ts`) returning `{ active, ids, anchor, enter, toggle, range, selectAll, clear, isSelected }`, a `ScreenHeader` selection variant, and an optional `checkbox`/`selected` prop on `TrackRow`. State-only + UI, M. Screen wiring is the bulk of the work.

---

## 4. Dialog / sheet conventions

| Convention | Meld implementation | Eeshara mapping |
|---|---|---|
| **Base confirm** | `DefaultDialog` in `Dialog.kt`: 24dp padding, icon/title/content, `FlowRow` end buttons; title centred only with icon. | New `src/components/ui/dialog.tsx` or a `confirm-sheet.tsx`; reuse `radius.lg`, `overlay.sheet`, `shadow.floating`. |
| **Destructive confirm** | Cancel + OK, error-tinted icon, not a red confirm label by default. Progress replaces the confirm label for slow work. | `src/utils/confirm.ts` for OS-level; themed sheet for bulk/in-app actions. |
| **Three-way confirm** | Duplicate playlist add: Skip duplicates / Add anyway / Cancel (`AddToPlaylistDialog.kt`). | Extend playlist picker; new state is local. |
| **Prompt with reset** | `ActionPromptDialog`: optional Reset pinned left, Cancel, OK. Used for cover edit note. | Not present; add only when a settings dialog needs reset. |
| **Text input** | `TextFieldDialog`: delayed autofocus, IME Done, empty-disable, counter, multi-field. | `playlist-picker-sheet.tsx` / `add-playlist-sheet.tsx` inline input. |
| **List in dialog** | `ListDialog`: custom full-width dialog + `LazyColumn` + `imePadding`; used for artist picker, already-in-playlist, add-to-playlist. | Can use `AnimatedSheet` with a list; no dialog-list component needed. |
| **Blocking progress** | `LoadingScreen`: non-dismissible dialog, determinate wavy bar, percent, optional cancel. | Add only for import/multi-step operations. |
| **Speed/pitch** | `SpeedDialog`/`TempoPitchDialog`: wide `AlertDialog`, Reset + OK, live application, stepper `ValueAdjuster`. | `sleep-timer-sheet.tsx` is the closest host; build `ValueStepper` in `ui/`. |
| **Settings sheet** | Sleep timer: `SegmentedButton` + spring `AnimatedVisibility` panels + time-range rows. | `sleep-timer-sheet.tsx`; use `Chip`/segmented control instead of M3 segmented buttons. |
| **Sheet dismissal** | Drag handle + scrim; `onDismissRequest` clears focus; player sheet supports predictive back. | `AnimatedSheet` already handles drag distance/velocity, backdrop, reduce-motion. Add Android back guard for non-dismissible states (already present). |
| **Nested page sheet** | `BottomSheetPage` replaces the menu with a detail page. | Requires single-host stack (see P3). |

**Anti-patterns in Meld worth correcting, not copying:** confirm labels are generic "OK" instead of the verb ("Delete playlist"); destructive icon-only rows lack labels; bulk delete and queue multi-delete have no confirm/undo; dialogs mix Material `AlertDialog` (speed) and custom `Dialog` (everything else), which produces two visual languages.

---

## 5. Animation and haptics conventions

### Motion
| Token/usage | Value in Meld | Where |
|---|---|---|
| Sheet / navigation spring | `spring(dampingRatio = NoBouncy, stiffness = StiffnessMediumLow)` | `constants/Dimensions.kt` (`NavigationBarAnimationSpec`, `BottomSheetAnimationSpec`) |
| Soft collapse/expand | `spring(stiffness = StiffnessMediumLow)` / `Low` | `BottomSheet.kt` |
| List item add/remove/move | `Modifier.animateItem()` on nearly every `LazyColumn` row | `Queue.kt`, `LocalPlaylistScreen.kt`, `ArtistScreen.kt`, `HistoryScreen.kt`, menus' empty/header items |
| Content size changes | `animateContentSize()` | `Menu.kt`, `Queue.kt` selection spacer, `Items.kt` expandable text |
| Playing indicator | random 50ms bar animation; 500ms fade in/out | `PlayingIndicator.kt` |
| Menu grid press | colour 200ms (`animateColorAsState`), animated scale in add-playlist create button (`MediumBouncy`) | `NewMenuComponents.kt`, `AddToPlaylistDialog.kt` |
| Refetch icon | 800ms rotation | `SongMenu.kt`, `AlbumMenu.kt`, `QueueMenu.kt` |
| Chips expand | `expandIn() + fadeIn()` / `shrinkOut() + fadeOut()`; option change slides horizontally | `ChipsRow.kt` |
| Player controls | `AnimatedContent` for play/pause/shuffle/repeat; animated weights for button sizes | `Player.kt`, `Queue.kt` |
| FAB | slide in/out vertically on scroll direction | `HideOnScrollFAB.kt` |

No shared-element transitions are used anywhere in the UI; album art continuity is achieved by reusing thumbnails in-place. Eeshara's `motion`/`springs` tokens already cover these: use `springs.gentle`/`settle` for sheets, `springs.press` for tap, `motion.fast`/`base` for colour, `motion.entrance` for row reveals, `motion.skeleton` for shimmer.

### Haptics
| Moment | Meld | Eeshara equivalent |
|---|---|---|
| Entering selection (long-press) | `HapticFeedbackType.LongPress` in every list screen | `haptics.medium()` |
| Long-press nav action | `LongPress` at the timeout threshold | `haptics.medium()` |
| Drag/drop reorder | not haptic in Meld; Eeshara already does `light` on start / `medium` on drop | keep |
| Swipe-to-remove | none | add `haptics.medium()` on commit (Eeshara queue already does before `onRemove`) |
| Add to playlist / save | none | `haptics.success()` |
| Error / quota | none | `haptics.error()` |

Eeshara is ahead here; the missing rule is *semantic* haptics on bulk/success operations. Add a one-line policy to `src/utils/haptics.ts` docs and use it consistently.

---

## 6. Adoption map — UI-only vs new state

| # | Pattern | Target Eeshara files | Change | Effort |
|---|---|---|---|---|
| 1 | Hosted action sheet | `track-menu-button.tsx`, `animated-sheet.tsx` | UI + small context | M |
| 2 | Grouped/described menu sections | `track-menu-button.tsx` | UI only | S–M |
| 3 | Long-press row menu | `track-row.tsx`, `pressable-scale.tsx` | UI only | S |
| 4 | Selection mode | new `hooks/use-track-selection.ts`, `screen-header.tsx`, `track-row.tsx`, `library-tab.tsx`, `playlist.tsx`, `queue.tsx` | New local state | M–L |
| 5 | Bulk action sheet | new `components/selection-actions-sheet.tsx`, `state/player.tsx`, `state/playlists.tsx`, `state/downloads.tsx`, `state/favorites.tsx` | State APIs for bulk verbs | M |
| 6 | Undo toast (queue/playlist/download) | `toast.tsx`, `app/queue.tsx`, `state/player.tsx`, `state/downloads.tsx` | UI + restore API | S–M |
| 7 | Playlist picker duplicates/sort | `playlist-picker-sheet.tsx` | UI + local state | S–M |
| 8 | Collection menus (album/artist/playlist) | new `collection-menu-button.tsx`, `app/playlist.tsx`, `app/artist.tsx`, `library-tab.tsx` | UI + handlers | M |
| 9 | Themed confirm sheet | new `ui/confirm-sheet.tsx`, call sites using `utils/confirm.ts` | UI only | S–M |
| 10 | Sort header (radio menu + direction) | new `ui/sort-header.tsx`, `library-tab.tsx`, `playlist.tsx` | UI + sort state | S |
| 11 | Filter chips row | `ui/chip.tsx`, `library-tab.tsx`, `search-tab.tsx` | UI only | S |
| 12 | Sticky date headers | `app/(tabs)/library.tsx` history pane / `library-tab.tsx` | UI; SectionList | S–M |
| 13 | Animated list transitions | `queue.tsx`, `playlist.tsx`, `library-tab.tsx` | Reanimated layout | S |
| 14 | Playing indicator + badge row | `track-row.tsx`, `queue/queue-row.tsx`, new `ui/playing-indicator.tsx` | UI only | S |
| 15 | Sheet stack / detail page | `animated-sheet.tsx`, `track-menu-button.tsx` | New host state | M |
| 16 | Swipe-to-queue on track rows | `track-row.tsx`, `preferences.ts` | UI + preference | M |
| 17 | Drag reorder with lock | `app/playlist.tsx`, `state/playlists.tsx` | State + UI | M |
| 18 | Pull-to-refresh remote lists | `home-tab.tsx`, `playlist.tsx`, `search-tab.tsx` | UI only | S |
| 19 | Blocking import progress | `file-loading-skeleton.tsx` / new `loading-dialog.tsx`, `app/(tabs)/files.tsx` | UI only | S |
| 20 | Stepper for speed | new `ui/value-stepper.tsx`, speed UI (player settings/sheet) | UI only | S |

**Token notes.** Use existing `colors.surface1/2`, `hairlineSoft`, `accentFaint`, `dangerSoft`, `overlay.sheet`, `layers.sheet`, `radius.md/lg`, `type.bodySm/caption/label`, `spacing.sm/md/lg`, `motion.fast/base`, `springs.gentle/settle/dismiss`. No new raw values are needed except a 3-bar indicator animation duration (`motion.progress` works). `control.md` (44) already satisfies Meld's 48dp minimum when used as the touch target; bump menu rows to 44–48.

---

## 7. Ranked top 15 interaction improvements for Eeshara

| Rank | Improvement | Where | Effort | Dependency |
|---|---|---|---|---|
| 1 | **Selection mode** (long-press, haptic, count header, select-all, range select, bulk sheet, back/close exit) | `library-tab.tsx`, `playlist.tsx`, `queue.tsx`, new `use-track-selection.ts` | M–L | Bulk verbs in player/playlists/downloads; selection header |
| 2 | **Undo for destructive removals** (action toast; restore queue position, download, playlist entry) | `toast.tsx`, `queue.tsx`, `state/player.tsx`, `state/downloads.tsx` | S–M | `removeFromQueue` returns index; `insertAt(index)` API |
| 3 | **Full track action sheet** (Like, Download, Share, View artist, View album, Details, descriptions, grouped sections) | `track-menu-button.tsx`, `track-row.tsx`, `state/favorites.tsx` | M | Track metadata for artist/album IDs; `expo-sharing`/`Share` |
| 4 | **Long-press any row → menu** (keep kebab; announce custom action) | `pressable-scale.tsx`, `track-row.tsx`, collection rows | S | — |
| 5 | **Playlist picker: duplicate resolution + sort chips + already-added rows** | `playlist-picker-sheet.tsx` | S–M | `isTrackInPlaylist` exists; add bulk check |
| 6 | **Collection row menus** (play/shuffle/share/rename/delete/pin/download) | new `collection-menu-button.tsx`, `playlist.tsx`, `artist.tsx`, `library-tab.tsx` | M | Playlist rename/remove APIs exist; album/artist API metadata |
| 7 | **Themed confirm sheet** with verb labels and 3-way variant | new `ui/confirm-sheet.tsx`; replace bulk `confirm()` call sites | S–M | — |
| 8 | **Sort header + filter chips** on Library and playlist | new `ui/sort-header.tsx`, `library-tab.tsx`, `playlist.tsx` | S–M | List sort state |
| 9 | **Playing indicator + richer active/played row treatment** (3 bars, 500ms fade, badge row) | new `ui/playing-indicator.tsx`, `track-row.tsx`, `queue-row.tsx` | S | — |
| 10 | **Swipe-to-queue on track rows** (labelled reveals, preference, a11y actions) | `track-row.tsx`, `preferences.ts` | M | ReanimatedSwipeable; avoid pager conflicts |
| 11 | **Animated list add/remove/move** (`LinearTransition`, item entering/exiting) | `queue.tsx`, `playlist.tsx`, `library-tab.tsx` | S | Reanimated 4.5 already installed |
| 12 | **Sheet stack / detail page** (track details, credits, lyrics without leaving context) | `animated-sheet.tsx` | M | Single Modal host with layer stack |
| 13 | **Sticky date headers + section index in History** | `library-tab.tsx` history pane | S–M | `SectionList`; play-history timestamps exist |
| 14 | **Pull-to-refresh on network lists** + skeleton while cold | `home-tab.tsx`, `playlist.tsx`, `search-tab.tsx` | S | `RefreshControl`; existing skeleton components |
| 15 | **Semantic haptics policy** (select on chips/tabs, medium on enter-selection/swipe commit, success on save, error on failure) | `utils/haptics.ts`, `ui/chip.tsx`, selection hook, playlist save | S | Policy doc only |

**Top 10 from the list (recommended sequence):** 1, 2, 3, 4, 5, 6, 7, 8, 9, 11.

---

## 8. Android-specific patterns — adapt or skip

| Android/Meld pattern | Expo/RN decision |
|---|---|
| `combinedClickable` long-press | **Adapt** to `Pressable` `onLongPress` + `delayLongPress≈300ms`; guard against firing after scroll and set `accessibilityHint`. |
| `LocalMenuState` + Composable content in a root sheet | **Adapt** to a React context + single `AnimatedSheet` host; don't hold ReactNode in state without a key/cleanup. |
| `ModalBottomSheet` full-height, drag handle, scrim | **Adapt** `AnimatedSheet`; iOS large detents differ — implement a single detent and `maxHeight`. |
| Nested `BottomSheetPage` over a menu | **Adapt with one Modal host and a layer stack**; nested RN `Modal`s are unreliable on iOS and Android back handling gets ambiguous. |
| `SwipeToDismissBox` remove-on-swipe | **Adapt** `ReanimatedSwipeable`; add visible action labels and `accessibilityActions`, and always pair with Undo. |
| Horizontal `SwipeToSongBox` (raw drag) | **Adapt cautiously** behind a preference; raw drag steals row taps and conflicts with horizontal carousels. Not a default. |
| Android `Toast` | **Skip**; use the existing in-app `ToastProvider` (works on web/iOS and can carry an action). |
| Material `Snackbar` + Undo | **Adapt** as an action toast; RN has no portable snackbar primitive. |
| `PredictiveBackHandler` progress animation | **Skip**; Android-only. Use `BackHandler`/`usePreventRemove` for the state change without predictive scrubbing. |
| `BackHandler`-only exit from selection | **Adapt**: hardware back is Android-only; iOS/web must have a visible close button (Eeshara's `ScreenHeader` right slot can host it). |
| `HapticFeedbackType.LongPress` | **Adapt** to `expo-haptics` `impactAsync(Medium)`/`selectionAsync`; no exact long-press type. |
| `Modifier.animateItem()` on `LazyColumn` | **Adapt** to Reanimated `LinearTransition`/`FadeIn`/`FadeOut` on `Animated.FlatList`; don't animate off-screen rows. |
| `stickyHeader` | **Adapt** to `SectionList` (`stickySectionHeadersEnabled` is iOS-only; Android needs a custom sticky or accept scrolling headers). |
| `PullToRefreshBox` / Material indicator | **Adapt** to `RefreshControl` (iOS) or a custom token-styled indicator on Android; don't copy the M3 container. |
| `SegmentedButton` (M3) | **Adapt** to Eeshara chips/segmented control; M3 segmented buttons look foreign on iOS. |
| `AlertDialog` for speed/pitch | **Adapt** to `AnimatedSheet` + tokenised stepper; wide Material alert reads Android. |
| `Intent.ACTION_SEND` share chooser | **Adapt** to React Native `Share` / `expo-sharing` / `Linking`; web uses `navigator.share` with a clipboard fallback. |
| `WindowInsets.systemBars` / edge-to-edge math | **Adapt** to `react-native-safe-area-context`; never copy fixed 64/80dp bars. |
| `LocalConfiguration.orientation` branching | **Adapt** to `useWindowDimensions`/breakpoints (`src/constants/tokens.ts` already has `breakpoints`). |
| `rememberSaveable` selection persistence | **Adapt carefully**: selection should survive rotation/re-render, but restoring a destructive mode after process death is hostile. Use ephemeral state keyed to screen focus. |
| `BasicAlertDialog` non-dismissible lyrics-selection overlay | **Skip**; trapping dismissal on iOS violates HIG. Keep an explicit Done/Cancel. |
| 24dp/6dp M3 card radii and 30% `surfaceVariant` fills | **Adapt** to Eeshara's `radius.md/lg` and `surface1/2`; do not import M3 shapes. |
| 15-second Home long-hold easter egg | **Skip**; undiscoverable and hostile to accessibility. |
| RTL start/end swipe semantics | **Adapt**: RN `I18nManager.isRTL`; define actions as leading/trailing, not left/right. |

---

## 9. Evidence index (Meld files cited)

`ui/component/BottomSheet.kt`, `BottomSheetMenu.kt`, `BottomSheetPage.kt`, `Menu.kt`, `NewMenuComponents.kt`, `Dialog.kt`, `Items.kt`, `Library.kt`, `ChipsRow.kt`, `SortHeader.kt`, `EmptyPlaceholder.kt`, `PlayingIndicator.kt`, `HideOnScrollFAB.kt`, `IconButton.kt`, `NavigationTitle.kt`, `AppNavigation.kt`, `SettingsSleepTimerDialog.kt`, `PlayerSlider.kt`, `WavySlider.kt`, `VolumeSlider.kt`, `Constants/Dimensions.kt`; `ui/menu/SongMenu.kt`, `YouTubeSongMenu.kt`, `SelectionSongsMenu.kt`, `QueueMenu.kt`, `PlaylistMenu.kt`, `AlbumMenu.kt`, `ArtistMenu.kt`, `PlaylistScreenMenus.kt`, `AddToPlaylistDialog.kt`, `PlayerMenu.kt`, `LoadingScreen.kt`; `ui/player/Queue.kt`, `Player.kt`; `ui/screens/playlist/LocalPlaylistScreen.kt`, `SpotifyPlaylistScreen.kt`; `ui/screens/HistoryScreen.kt`, `AlbumScreen.kt`, `artist/ArtistAlbumsScreen.kt`; `ui/utils/AppBar.kt`.

**Eeshara files inspected:** `src/components/track-menu-button.tsx`, `track-row.tsx`, `animated-sheet.tsx`, `pressable-scale.tsx`, `playlist-picker-sheet.tsx`, `toast.tsx`, `screen-header.tsx`, `ui/chip.tsx`, `queue/queue-row.tsx`, `library/library-tab.tsx`; `src/app/queue.tsx`, `playlist.tsx`; `src/state/player.tsx`, `playlists.tsx`, `downloads.tsx`, `favorites.tsx`; `src/utils/haptics.ts`, `confirm.ts`; `src/constants/tokens.ts`.
