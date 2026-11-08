# Meld → Eeshara: player, queue and playback audit

Scope: playback, player UI, queue, audio-adjacent features. Meld snapshot at `C:\Users\harsha\AppData\Local\Temp\opencode\meld`, source root `app/src/main/kotlin/com/metrolist/music`. Eeshara inspected read-only at `E:\music\src`. No app source was modified; this is the only file written.

Labels used for adoptable ideas: **IMPLEMENT NOW** = UI/local state only; **NEEDS STATE/API** = new player state, `src/state` action, or `src/api` data; **NOT APPLICABLE** = native platform work or a product area Eeshara does not have.

Meld is a Compose/Media3 app. Its player is one service (`playback/MusicService.kt`, `playback/PlayerConnection.kt`) feeding several independent surfaces: a full player bottom sheet, a mini player, a second queue bottom sheet stacked over it, a menu overlay, and separate routes for EQ, Listen Together and recognition. That separation is the main structural lesson: the queue is a first-class control surface, not a list appended to the player.

---

## 1. Full player — `ui/player/Player.kt` (`BottomSheetPlayer`, 2177 lines)

**Layout and controls**
- Bottom sheet that collapses into `MiniPlayer` and expands to full height.
- Background: `BLUR` (100 px artwork, 150 dp blur, 0.3 black scrim), `GRADIENT` (Palette-extracted 3-stop gradient, cached per track), or `DEFAULT`. Pure-black option. Background and button styles are user preferences.
- Header: artwork thumbnail (hidden when inline lyrics are on), title, artist. Title tap opens the album; artist names are annotated spans that open the artist. Long-press on title/artist copies the text and shows a toast.
- Right-side action cluster in the new design: asymmetric rounded buttons for **Share**, **Favorite**, **More**; with inline lyrics on they become **Fullscreen**, **Lyrics menu**, **More**.
- Progress: three slider styles (default, wavy/squiggly, slim), elapsed/total labels. Transport: previous, play/pause (68 dp, animated width weights), next; plus repeat and like in the legacy design.
- Queue peek bar at the bottom: queue, sleep timer, shuffle, lyrics, repeat, overflow. Long-pressing? None; each is a tap target.
- Landscape: split layout, artwork/lyrics left, controls right; `isFullScreen` hides the queue strip and status bar and can keep the screen on.

**Gestures and queue manipulation**
- The sheet itself is dragged; `BackHandler` collapses it. The player has no swipe-to-skip on the page (that lives in `MiniPlayer` and `Thumbnail`).
- Dismissing the player (`onDismiss`, Player.kt ~923) calls `clearAutomix()`, `player.stop()` and `clearMediaItems()` — swiping the player away is destructive: it stops playback and clears the queue, unless the user is a Listen Together guest.
- Title/artist long-press copy; no long-press on artwork.
- Queue manipulation happens in `Queue.kt`, not here.

**States**
- Restored queue metadata is shown before the stream resolves; duration is seeded from metadata so the slider has a range while paused/restoring.
- `STATE_ENDED` turns play into replay (seek 0 + play). Buffering uses the spinner in mini player/thumbnail; error content is delegated to `PlaybackError.kt`.
- Repeat-one auto-switches to repeat-all after a *natural* end (not on manual skip). Sleep timer chip shows a live countdown. Listen Together guests lose seek/skip/repeat and the play button becomes mute.
- Cast state replaces local position/duration; manual seeks are protected from cast position overwrite for 1.5 s.

**Ideas for Eeshara**
1. **IMPLEMENT NOW** — an overflow “More” control on `src/app/player.tsx` consolidating Share, copy link, media details, volume and sleep. The screen currently has only Save / Playlist / Lyrics; all of this can be a local sheet.
2. **IMPLEMENT NOW** — make the title tappable to the album and the artist line tappable to the artist, with long-press-to-copy. `player.tsx` already has `track.album`/`track.artist`; navigation targets exist (`/artist`, `/album`).
3. **NEEDS STATE/API** — an inline lyrics pane toggled from the player instead of pushing `/lyrics`. Plain text is UI-only; synced highlighting needs timed lyrics from `src/api/lyrics.ts`.
4. **IMPLEMENT NOW** — a fullscreen/landscape “console” mode that hides chrome and the queue bar. This is layout-only, and Eeshara already has immersive safe-area handling.

---

## 2. Mini player — `ui/player/MiniPlayer.kt` (50 KB)

**Layout and controls**
- Two designs. New: artwork with play/pause overlay and a **circular progress ring drawn around the thumbnail**, title/artist, dedicated prev/next, and a progress-aware play button. Background can be default, transparent, blur, gradient or pure black.
- Legacy variant keeps the same information with a thinner row.

**Gestures and queue manipulation**
- Horizontal swipe on the thumbnail/row skips tracks (right = previous, left = next) with configurable sensitivity (`SwipeSensitivityKey`) and an optional swipe-thumbnail preview. It is deliberately disabled for Listen Together guests and at queue edges.
- Tap expands the player. No long-press action.

**States**
- Ended → replay icon. Buffering/loading → spinner. Guest → mute icon. Cast → cast playback state drives the button. Progress is drawn in the draw phase so 1 Hz position updates do not recompose the row.

**Ideas for Eeshara**
1. **IMPLEMENT NOW** — Eeshara's `now-playing-bubble.tsx` already has a 2 px progress strip and swipe-to-skip, so this is mostly parity. A circular ring around the artwork/play button would add glanceable progress without a new API; optional visual upgrade.
2. **NOT APPLICABLE** — the sensitivity preference and background-style matrix are over-configuration for Eeshara's single dark design.
3. **IMPLEMENT NOW** — mirror Meld's explicit “replay” state when a queue ends instead of leaving a generic play icon; `phase`/`queue` already expose this.

---

## 3. Queue — `ui/player/Queue.kt` (1348 lines)

**Layout and controls**
- A second bottom sheet anchored above the player. Collapsed state is the six-button strip (queue, sleep, shuffle, lyrics, repeat, overflow). Expanded state is a full-height list.
- Header: queue title, song count and total queue duration, plus a **lock** toggle that disables all editing. In selection mode the header becomes close / “n selected” / select-all checkbox / overflow.
- Rows: artwork, title, artist, duration, active/playing indicator, overflow button, drag handle. Bottom bar: shuffle, collapse chevron, repeat.
- Automix (“Similar content”) section below the queue, visually separated, with per-row **play next** and **add to queue** buttons.

**Gestures and queue manipulation**
- Tap the current row toggles play/pause; tap another row seeks to it and starts playback. Long-press enters multi-select with haptic feedback.
- Drag the handle to reorder. When shuffle is on, Meld rebuilds a `DefaultShuffleOrder` instead of a raw move, preserving shuffle semantics.
- Swipe a row (either direction) to remove it, with an **Undo** snackbar that re-adds and repositions the item. This only exists while the queue is unlocked; default is locked.
- Multi-select overflow (`SelectionMediaMetadataMenu`) supports play, shuffle, add to queue, add to playlist, like all, download/remove, delete.
- Auto-scrolls to the current row on queue or index change.

**States**
- Guest mode: no drag, swipe, select, shuffle or repeat; rows are read-only.
- Empty queue is not given a designed empty state; the player still shows its transport. (Eeshara's `queue-empty.tsx` is better here.)
- Persisted queues can contain automix rows; the player gates auto-append on the live “similar content” setting.

**Ideas for Eeshara**
1. **IMPLEMENT NOW** — per-row overflow in `src/components/queue/queue-row.tsx` with Play next, Add to queue, Go to artist, Go to album, Remove. The actions and navigation already exist; the queue currently offers only swipe-remove.
2. **IMPLEMENT NOW** — Undo after swipe-remove. `removeFromQueue` is available; hold the removed item locally and reinsert on snackbar action. This removes the fear of an accidental full-swipe.
3. **IMPLEMENT NOW** — header totals (count + total duration) and an edit-lock toggle. Count/duration derive from `order`; lock can be local state.
4. **NEEDS STATE/API** — multi-select bulk actions (queue many, remove many). Local selection state plus existing `removeFromQueue`/`queueTracks`; the missing piece is a bulk remove action in `src/state/player.tsx`.

---

## 4. Player menu — `ui/menu/PlayerMenu.kt` (2231 lines)

**Layout and controls**
- Top: cast device row (if casting) and a **volume slider**.
- Action grid: Start radio, Add to playlist, Copy link; Spotify add when authenticated. Guests get two columns and lose radio.
- Group 1: View artist / View album or podcast, Add to/Remove from library, Pin to speed dial. Group 2: download/remove download/downloading progress.
- Group 3: Listen Together (badge with pending suggestion count), Resync for guests. Group 4: YouTube match override, Qobuz override, Details, Equalizer, System equalizer, Advanced (tempo/pitch or speed).

**Gestures and queue manipulation**
- Standard menu taps; no gestures. Download item is state-aware: completed → “Remove download”, queued/downloading → progress + cancel, otherwise “Download”.
- Radio rebuilds the queue from the current track with a seamless transition.

**States**
- Casting changes the volume target and shows the device.
- `.isListenTogetherGuest` hides radio and shrinks the grid; pending suggestions badge is live.
- Audio-effect availability is checked before offering the system EQ intent.

**Ideas for Eeshara**
1. **IMPLEMENT NOW** — a single “More” sheet on the player with Share, Copy link, Details, Sleep, and volume. This is the cheapest way to close most of the control gap; `setVolume` already exists in `src/state/player.tsx`.
2. **IMPLEMENT NOW** — state-aware download action: progress while downloading, “Remove download” when complete. `DownloadButton` exists but the player should surface the state in the overflow, not just a save icon.
3. **NEEDS STATE/API** — “Start radio” for the current track using Eeshara's existing recommendation builder (`buildRelatedQueue`-style logic in `src/state/player.tsx`). It can append an endless related tail without a new endpoint.
4. **NOT APPLICABLE** — Spotify/Qobuz/YouTube-match overrides and speed dial are tied to Meld's metadata stack.

---

## 5. Playback speed and pitch — `PlayerMenu.kt` (`TempoPitchDialog`, `SpeedDialog`)

**Layout and controls**
- Tempo: 0.25×–2.0× in 0.05 steps via a `ValueAdjuster`; pitch transpose −12…+12 semitones; Reset; OK. In a Listen Together room the tempo control is hidden (host owns tempo) but pitch remains adjustable.
- When “varispeed” is enabled in settings, the advanced dialog switches to a single speed control that ties pitch to speed (tape-style), otherwise speed and pitch are independent.

**Gestures and queue manipulation**
- Stepper/value adjuster, no gestures, no queue impact. Playback parameters are copied to the secondary player during crossfade swaps, so speed survives track transitions.

**States**
- Applies live to `player.playbackParameters`; no explicit preset list or per-track persistence. Reset returns 1.0× / 0 semitones.

**Ideas for Eeshara**
1. **NEEDS STATE/API** — a speed sheet (0.5×, 0.75×, 1×, 1.25×, 1.5×, 1.75×, 2×) wired to expo-audio's playback-rate API. Persist it in the player session so it survives a restore, and show an “1.5×” chip near the title.
2. **NOT APPLICABLE** — independent pitch transpose is not exposed by expo-audio's standard player and would need a native DSP module.
3. **IMPLEMENT NOW** — if speed is added, make the chip itself the reset target (tap → 1×), matching Meld's Reset affordance without a dialog.

---

## 6. Sleep timer — `playback/SleepTimer.kt`; dialogs in `Player.kt` and `Queue.kt`

**Layout and controls**
- AlertDialog: 5–120 minute slider (5-minute steps), “Set as default”, “End of song”, OK/Cancel. The same dialog is duplicated in the player and queue.
- Settings also expose automatic scheduled sleep timer (start/end time, repeat, custom days) plus “stop after current song” and “fade out”.

**Gestures and queue manipulation**
- No gestures. Starting a timer while one is active replaces it; tapping the timer chip in the queue clears an active timer, otherwise opens the dialog.

**States**
- Minute timer: `triggerTime` countdown; at expiry, pause. “End of song”: `pauseWhenSongEnd`, completed on media-item transition or `STATE_ENDED`. Time + “stop after current song”: expiry arms pause-at-end instead of pausing mid-track.
- **Fade-out**: a 60-second linear volume ramp (`computeSleepTimerVolumeMultiplier`), applied as a player volume multiplier combined with the audio-focus multiplier. The timer restores 1.0 on clear.
- Guest mode disables the timer controls.

**Ideas for Eeshara**
1. **NEEDS STATE/API** — fade-out for the last 60 s. Eeshara's timer currently calls pause at expiry; add a gain ramp to `player.volume` in `src/state/player.tsx` (or a dedicated gain) and restore it on cancel.
2. **IMPLEMENT NOW** — add “stop after current song” as a time-timer modifier; `sleepEndOfTrack` already exists, so this is a second flag plus an end-of-track check.
3. **IMPLEMENT NOW** — remember the last chosen duration as the default. Eeshara's `SleepTimerSheet` always starts from the same six chips; persisting the last custom value is a small preference.
4. **NEEDS STATE/API, LATER** — scheduled/recurring sleep timers. Useful, but a scheduler is scope creep; keep the manual timer first.

---

## 7. Lyrics — `Player.kt` (`InlineLyricsView`), `ui/component/Lyrics.kt`, `LyricsLine.kt`, `ui/menu/LyricsMenu.kt`

**Layout and controls**
- Inline pane replaces the artwork when lyrics are toggled in the player; same pane in landscape occupies the left half.
- Full lyrics: multiple providers (LrcLib, KuGou, Musixmatch, YouTube subtitles, BetterLyrics/TTML, Zemer, Paxsenix), provider menu, offset dialog, translation and romanization settings, background-vocal display.
- Synced rendering: active line full opacity/accent, surrounding lines dimmed; word-by-word karaoke fill; tap a line to seek; auto-scroll follows playback.

**Gestures and queue manipulation**
- Tap a lyric to seek; scroll manually pauses auto-follow; no queue actions.
- The inline pane fetches missing lyrics on open and **prefetches the next queue item** only while visible, foregrounded, and after the current row has loaded — an explicit bandwidth guard.

**States**
- Loading (`ContainedLoadingIndicator`), `LYRICS_NOT_FOUND`, offline/no provider, unsynced plain text, and synced timed lyrics. Lyrics are cached in the DB (`LyricsEntity`).

**Ideas for Eeshara**
1. **NEEDS STATE/API** — synced lyrics with active-line highlight, auto-scroll and tap-to-seek. `src/app/lyrics.tsx` renders one plain text blob; this needs timed LRC parsing and timing data in `src/api/lyrics.ts`.
2. **NEEDS STATE/API** — offset control and “no lyrics / error” distinction. Eeshara already distinguishes error vs empty; offset is a small addition once timing exists.
3. **IMPLEMENT NOW** — prefetch lyrics for the next track when `/lyrics` is open and the app is foregrounded. No new API, just a second `getLyrics` call with the existing cache.
4. **IMPLEMENT NOW** — an inline lyrics toggle on `player.tsx` (plain text first, synced later). This is the highest-visibility use of the existing `/lyrics` payload.

---

## 8. Playback error — `ui/player/PlaybackError.kt`

**Layout and controls**
- Error icon, headline (“Playback failed” vs “No internet”), 3-line explanation, monospace error code, cause chain, Retry and Copy (full diagnostic report).
- Guidance is reason-specific: age-restricted/explicit login, cancelled job, offline, unknown.

**Gestures and queue manipulation**
- Buttons only. No automatic queue change. The copy report includes track, stream client and error chain for support.

**States**
- Offline, age-restricted, job-cancelled, unknown; retry can re-resolve the stream. Queue is preserved so retry is safe.

**Ideas for Eeshara**
1. **IMPLEMENT NOW** — promote `error` in `player.tsx` from a red artist line to a compact recovery card with reason, Retry, and “Copy details”. The error string and retry path already exist.
2. **NEEDS STATE/API** — auto-skip to the next track on repeated errors, with a setting. `next()` exists; the missing part is an error counter and policy.
3. **NEEDS STATE/API** — “Retry with other source” (YouTube ↔ JioSaavn) when a stream URL fails. `resolveStreamUrl` and source switching exist in the player state but aren't exposed as a recovery action.

---

## 9. Equalizer — `ui/screens/equalizer/EqScreen.kt`, `wizard/WizardScreen.kt`, `EQViewModel.kt`

**Layout and controls**
- Profile list with a live frequency-response graph at the top, “No equalization”, custom profiles with band count, radio selection, delete with confirmation, empty state with an import button.
- Add menu: EQ Wizard or import from a text file. Import parses a profile file and shows read/parse errors.
- Wizard: download the AutoEq device database, search by model, select a model, then multi-select variants (source/rig descriptions), save. Animated step transitions, loading and error snackbar.
- Player menu also offers the Android system equalizer via `ACTION_DISPLAY_AUDIO_EFFECT_CONTROL_PANEL` with the player's audio session.

**Gestures and queue manipulation**
- List taps and radio buttons; no gestures. No queue interaction.

**States**
- No profiles, active profile, apply failure dialog, import failure, database not downloaded, model search empty, variant loading.

**Ideas for Eeshara**
1. **NOT APPLICABLE (for now)** — a full EQ needs native audio-session access; Expo Go cannot host it. A dev-build module or `expo-intent-launcher` to the system EQ is the only realistic first step.
2. **NEEDS STATE/API** — “Open system equalizer” from player settings on Android. Low effort, but only works in a dev build and only if the device exposes the intent.
3. **NOT APPLICABLE** — AutoEq profile import is meaningless without the DSP pipeline.

---

## 10. Listen Together — `ui/screens/ListenTogetherScreen.kt` (62 KB), `ui/menu/PlayerMenu.kt` dialog, `listentogether/`

**Layout and controls**
- Not-configured state; header and description; connection card with Connect/Disconnect/Reconnect and state label; room card with code, copy link/code, host/guest badge; connected-users list with host/you badges; pending join requests approve/reject; pending song suggestions approve/reject; join/create room form (username + code); link to settings; leave room.
- Player integration: guest play button becomes mute, seek/skip/repeat/shuffle disabled, “Resync” in the player menu, pending-suggestion badge on the entry.

**Gestures and queue manipulation**
- Host can kick, block, permanently kick or transfer ownership via a user action dialog. Guests can suggest songs; host approval adds them to the shared queue. Resync re-aligns position after drift. No drag gestures.

**States**
- Connection: disconnected/connecting/connected/reconnecting/error. Room: none/host/guest, waiting for approval, invalid code, denied, kicked. The protocol uses a server clock and an action receiver for playback sync.

**Ideas for Eeshara**
1. **NOT APPLICABLE** — this is a whole product (88 KB client, 98 KB manager, protocol, server, auth, moderation). Not a player polish item.
2. **IMPLEMENT NOW (only if party mode is ever built)** — the guest mute-instead-of-fake-transport pattern is good: never show a pause button a guest cannot use. Eeshara has no party mode, so nothing to do today.

---

## 11. Recognition — `ui/screens/recognition/RecognitionScreen.kt`, `RecognitionHistoryScreen.kt`, `quicksettings/MusicRecognizerTileService.kt`

**Layout and controls**
- Ready: large tap-to-recognize target. Listening: pulsing mic and Cancel. Processing: spinner. Success: artwork, title/artist, “Play on app”, “Re-listen”, Close. No match and error states with Try again.
- History: list of past matches with delete-per-item, clear-all confirmation, empty state, tap to reopen.
- Entry points: app screen, Quick Settings tile, home-screen widget (1×1 mic, 1×3/1×4 with artwork and state), foreground service for capture.

**Gestures and queue manipulation**
- Tap to start/stop; history item delete. “Play on app” starts the matched track in the queue. No queue editing.

**States**
- idle/listening/processing/success/no-match/error, permission denied, service errors. The widget mirrors all of these states.

**Ideas for Eeshara**
1. **NOT APPLICABLE** — Shazam-style fingerprinting, audio capture and a foreground service are a separate native feature, not a playback improvement.
2. **NEEDS STATE/API (cheap alternative)** — a “Find this song” action that launches an external recognition app or shares the current track, if user research shows demand. Do not build the fingerprinting stack for parity.

---

## 12. Widgets and Quick Settings — `widget/`, `quicksettings/`

**Layout and controls**
- Music widget: artwork, title/artist, play/pause, like, next, previous, progress.
- Turntable widget: rotating-art variant with the same transport.
- Playlist widget: idle “not playing” state plus quick-pick playlists/targets.
- Recognition widget: animated mic, compact and wide layouts, result states.
- QS tile: one-tap recognition.

**Gestures and queue manipulation**
- Widget buttons send `PendingIntent` actions to `MusicService`; like toggles library state; quick picks start a playlist. No drag.

**States**
- Service-not-running shows a default layout; widget updates only while the service runs to avoid Android 14 background-start crashes. Recognition widget has its own state machine.

**Ideas for Eeshara**
1. **NOT APPLICABLE (Expo Go)** / **NEEDS NATIVE BUILD (dev client)** — a home widget requires an Android `AppWidgetProvider` via a config plugin and cannot ship through Expo Go. Defer until Eeshara has a dev-build release channel.
2. **IMPLEMENT NOW** — Eeshara's media notification already exposes next/prev/shuffle/repeat; make sure the notification's like action and progress match the player's actual state (verified config in `src/utils/expo-audio-notification.ts`).
3. **NOT APPLICABLE** — the recognition tile has no Eeshara counterpart.

---

## 13. Track and selection menus — `ui/menu/QueueMenu.kt`, `SelectionSongsMenu.kt`, `SongMenu.kt`, `YouTubeSongMenu.kt`

**Layout and controls**
- `QueueMenu`: Start radio, Add to playlist, Share, Play next, Add to queue, download states, View artist, View album, Refetch, Details.
- Selection menu: Play, Shuffle, Play next, Add to queue, Add to playlist, like/dislike all, download/remove download/remove from cache, delete uploads.
- Song menus add library, speed dial, Spotify/Qobuz match, etc.

**Gestures and queue manipulation**
- Menus are tap-driven. Selection is entered by long-press on a queue or list row. “Play next” inserts after the current item; “Add to queue” appends.

**States**
- Download state drives the menu item; selection menus compute “all liked” and “all in library” to choose the label. Actions are hidden for guests.

**Ideas for Eeshara**
1. **IMPLEMENT NOW** — reuse `src/components/track-menu-button.tsx` in the player and queue rows. Eeshara already has Play next / Add to queue on artist and playlist rows, but the player and queue omit them.
2. **IMPLEMENT NOW** — add “Go to artist/album” and “Share” to that menu. The routes and track fields exist; no API work.
3. **NOT APPLICABLE** — refetch/alternate-version/speed-dial actions depend on Meld's metadata providers.

---

## 14. Playback engine and settings — `playback/MusicService.kt`, `ui/screens/settings/PlayerSettings.kt`

| Capability | Meld implementation | Eeshara status |
|---|---|---|
| Gapless | ExoPlayer default; explicit “crossfade gapless” toggle | PARTIAL — platform default only, no setting |
| Crossfade | Secondary player swap, 1–12 s duration, disables offload | MISSING |
| Skip silence | ExoPlayer `skipSilenceEnabled` plus custom 2 s/15 s instant skipper | MISSING |
| Volume normalization | Custom PCM gain processor driven by loudness level | MISSING |
| Audio focus | `AUDIOFOCUS_GAIN`; duck to 0.2; pause/resume on transient loss; becoming-noisy | PARTIAL — native/default handling only |
| Pause on mute | Setting | MISSING |
| Resume on Bluetooth connect | Setting, receiver-driven | MISSING |
| Persistent queue | Serialized queue + automix + player state, exact position | HAVE — `player-session.ts`, robust restore |
| Remember shuffle/repeat | Settings, restored from DataStore | HAVE — session stores both |
| Prevent duplicate tracks | Setting | PARTIAL — `addToQueue` returns false on duplicates |
| Auto-skip on error | Setting | MISSING |
| Playback speed / pitch | Tempo 0.25–2.0, ±12 semitones, varispeed mode | MISSING |
| Audio offload / AudioTrack params | Settings | NOT APPLICABLE to expo-audio |
| Seek ±10 s | Configurable “addup” (incremental double-tap) | PARTIAL — fixed ±10 s buttons |
| Headset controls | Media session + becoming-noisy + Bluetooth resume | PARTIAL — notification transport only |
| Android Auto | `AndroidAutoSettings.kt` | MISSING |
| Sleep timer | Minutes, end-of-track, stop-after-current, 60 s fade, schedule | PARTIAL — minutes + end-of-track only |
| Widget / QS tile | Four widgets + recognition tile | MISSING |

---

## 15. Eeshara feature checklist (verified against `src/app/player.tsx`, `src/app/queue.tsx`, `src/app/lyrics.tsx`, `src/components/home/sleep-timer-sheet.tsx`, `src/state/player.tsx`)

| Feature | Status | Evidence / gap |
|---|---|---|
| Full player sheet | HAVE | `player.tsx`, gesture-driven |
| Mini player | HAVE | `now-playing-bubble.tsx`, progress + swipe skip |
| Queue page | HAVE | `queue.tsx`, chunked render |
| Reorder queue | HAVE | drag handle, `moveOrder` |
| Swipe remove | HAVE | upcoming rows only |
| Undo remove | MISSING | full swipe deletes immediately |
| Clear queue | HAVE | confirm dialog, `clearQueue` |
| Queue multi-select | MISSING | no selection mode |
| Queue edit lock | MISSING | always editable |
| Queue totals (count/time) | MISSING | only “up next” count badge |
| Queue row overflow menu | MISSING | queue row has no menu |
| Play next / add to queue | HAVE | artist/playlist track rows; absent from player/queue |
| Similar content / automix | PARTIAL | recommendation state exists, no queue surface |
| Sleep timer minutes | HAVE | 5/10/15/30/45/60 + custom |
| Sleep end of track | HAVE | `sleepEndOfTrack` |
| Sleep fade-out | MISSING | timer pauses directly |
| Sleep “stop after current” | MISSING | end-of-track only |
| Sleep default memory | MISSING | no persisted default |
| Playback speed | MISSING | no rate control |
| Pitch / transpose | MISSING | not exposed by expo-audio |
| Skip silence | MISSING | no setting |
| Normalization | MISSING | no setting |
| Equalizer | MISSING | none in app settings |
| Crossfade | MISSING | none |
| Gapless | PARTIAL | platform default only |
| Audio focus | PARTIAL | native handling, no duck/pause settings |
| Headset/unplug behavior | PARTIAL | native media session; no explicit setting |
| Bluetooth resume | MISSING | none |
| Android Auto | MISSING | none |
| Widget / QS tile | MISSING | Expo Go; native work required |
| Listen Together | MISSING | no social playback |
| Song recognition | MISSING | no capture/fingerprint feature |
| Synced lyrics | MISSING | plain text only |
| Active-line highlight | MISSING | plain text only |
| Tap lyric to seek | MISSING | plain text only |
| Lyrics offset | MISSING | no timing |
| Lyrics translation/romanization | MISSING | plain text only |
| Lyrics prefetch next | MISSING | demand-only fetch |
| Buffering state | HAVE | spinner on play button |
| Error state + retry | PARTIAL | red artist line + retry icon; no recovery card |
| Error diagnostics | MISSING | no copyable report |
| Auto-skip on error | MISSING | playback stops at error |
| Persistent queue/position | HAVE | `player-session.ts`, 5 s position writes |
| Resume-before-load | HAVE | `resumePosition` |
| Volume control | MISSING | state supports `setVolume`; no UI in player |
| Share/copy link | MISSING | no player overflow |
| Media details | MISSING | none |
| Start radio | MISSING | recommendations exist internally |
| Cast | MISSING | no cast integration |
| Download from player | HAVE | `DownloadButton` “Save” |
| Download progress/remove in menu | PARTIAL | button toggles save; no menu state |
| Fullscreen/landscape player | PARTIAL | immersive gestures, no landscape layout |
| Inline lyrics | MISSING | separate `/lyrics` route only |
| Repeat-one → repeat-all auto-switch | HAVE? | Eeshara has repeat modes; no surprising auto-switch (good) |

---

## 16. Ranked top 12 recommendations

| # | Recommendation | Screen / file | Effort | Dependency |
|---|---|---|---|---|
| 1 | Per-row overflow menu: Play next, Add to queue, Go to artist, Go to album, Remove | `src/components/queue/queue-row.tsx`, `track-menu-button.tsx` | S | none |
| 2 | Player “More” sheet: Share, Copy link, Details, Volume, Sleep | `src/app/player.tsx` + new sheet | S | none (`setVolume` exists) |
| 3 | Queue header totals + edit lock + Undo after removal | `src/app/queue.tsx` | S | local state; `removeFromQueue` exists |
| 4 | Sleep timer fade-out (last 60 s) + remember last duration | `sleep-timer-sheet.tsx`, `src/state/player.tsx` | M | `src/state` volume/gain |
| 5 | Playback speed sheet (0.5–2.0×) with active-speed chip | player + new sheet | M | expo-audio rate API, `src/state` |
| 6 | Error recovery card with reason, Retry, Copy diagnostics | `src/app/player.tsx` | S | existing `error` state |
| 7 | Auto-skip on repeated error + “retry other source” action | `src/state/player.tsx` | M | `src/state` + `src/api` |
| 8 | Queue multi-select and bulk remove/queue-near | `src/app/queue.tsx` | M | local selection + new bulk action |
| 9 | Synced lyrics: active line, auto-scroll, tap-to-seek, offset | `src/app/lyrics.tsx`, `src/api/lyrics.ts` | L | timed-lyrics API |
| 10 | Vertical/horizontal volume control + mute in player | `src/app/player.tsx` | S | `setVolume`/mute state |
| 11 | “Similar content” tail in queue using existing recommendations | `src/app/queue.tsx`, `src/state/player.tsx` | M | `src/state`/`src/api` |
| 12 | “Start radio / endless mix” action from the player | player menu, player state | M | existing recommendation builder |

Honourable mention: **inline plain-text lyrics toggle** on the player. It is UI-only today and becomes the natural home for synced lyrics later.

---

## 17. What not to copy, and why

- **Duplicated sleep-timer dialog** in `Player.kt` and `Queue.kt`. Two copies of the same 100-line dialog drift. Eeshara already has one `SleepTimerSheet`; keep one.
- **Dismissing the player stops playback and clears the queue** (`Player.kt onDismiss`). A down-swipe is a navigation gesture, not “stop and destroy my queue.” Eeshara's swipe-down only closes; keep that.
- **Queue edit lock on by default** (`Queue.kt`, `QueueEditLockKey`). Hiding drag and swipe behind a lock makes the queue look broken. If Eeshara adds a lock, default it off and remember the choice.
- **Sleep fade implemented as a global player-volume multiplier.** Meld has to combine it with the audio-focus multiplier. Eeshara should ramp a dedicated gain or the player volume and restore it carefully; otherwise a user volume change mid-fade corrupts the restored level.
- **Automatic repeat-one → repeat-all on natural end** (`Player.kt` ~775). It is surprising and makes “repeat one” lie. Do not adopt.
- **Gesture stacking on the player page** (page swipe up for queue, down to dismiss, artwork swipe to skip, queue header drag). Eeshara already has three page gestures; adding more would hurt discoverability. Prefer explicit buttons.
- **Pin to speed dial, Spotify/Qobuz match overrides, YouTube version picker.** These are specific to Meld's metadata-resolution stack and would be dead code in Eeshara.
- **The entire Listen Together stack** (protocol, client, manager, moderation, server clock). It is a product, not a player feature; only revisit if social listening is a stated goal.
- **Shazam-style recognition + foreground capture service + recognition widget + QS tile.** Huge native surface for a feature users can get from a dedicated app; an external intent is the sensible first step.
- **Four home-screen widgets and Android Auto.** They require native modules, receivers and a dev-build release pipeline. Do not fake them in Expo Go.
- **Cast support.** Meld's cast handler is deeply tied to its Media3 service; expo-audio has no equivalent. Not a UI port.
- **Audio offload and AudioTrack playback-parameter settings.** These are ExoPlayer internals; exposing them in Eeshara would be dishonest.
- **Varispeed (speed changes pitch).** Offer pitch-corrected speed only; most listeners expect speed without chipmunk vocals.

---

## 18. Meld file index used

- `ui/player/Player.kt` — full player, inline lyrics, sleep dialog, more menu.
- `ui/player/MiniPlayer.kt` — collapsed player, swipe-to-skip, circular progress.
- `ui/player/Queue.kt` — queue sheet, drag, swipe+undo, selection, automix.
- `ui/player/PlaybackError.kt` — recovery UI and diagnostics.
- `ui/player/Thumbnail.kt` — artwork swipe between tracks, double-tap ±10 s.
- `ui/menu/PlayerMenu.kt` — volume, actions, tempo/pitch, speed, Listen Together.
- `ui/menu/QueueMenu.kt` — per-track queue actions.
- `ui/menu/SelectionSongsMenu.kt` — bulk selection actions.
- `playback/MusicService.kt` — audio focus, crossfade, skip silence, normalization, persistent queue, restore, resume-on-Bluetooth, auto-skip.
- `playback/SleepTimer.kt` — timer modes and 60 s fade math.
- `playback/audio/SilenceDetectorAudioProcessor.kt` — instant silence skip.
- `playback/audio/VolumeNormalizationAudioProcessor.kt` — PCM gain.
- `ui/screens/equalizer/EqScreen.kt`, `wizard/WizardScreen.kt` — EQ profiles/wizard.
- `ui/screens/ListenTogetherScreen.kt` — room/connection/moderation UI.
- `ui/screens/recognition/RecognitionScreen.kt`, `RecognitionHistoryScreen.kt`.
- `quicksettings/MusicRecognizerTileService.kt`.
- `widget/MusicWidgetReceiver.kt`, `TurntableWidgetReceiver.kt`, `PlaylistWidgetReceiver.kt`, `MusicRecognizerWidgetReceiver.kt`.
- `ui/screens/settings/PlayerSettings.kt` — full playback preference surface.
