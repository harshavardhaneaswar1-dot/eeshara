# Eeshara

An Expo (SDK 58) Android-first music and file app. Streams from two catalogues — JioSaavn and YouTube Music — with combined search, an up-next queue, favorites, saved playlists, a sleep timer, document viewing, and an AI assistant.

## Requirements

- Node 20+
- npm (or yarn/pnpm/bun)

## Getting started

```bash
npm install
npx expo start
```

Then press `a` for Android, `i` for iOS, or `w` for web. A development build (`npx expo run:android|ios`) is required for anything beyond Expo Go.

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Start the Expo dev server |
| `npm run android` / `ios` / `web` | Start on a specific platform |
| `npm run lint` | ESLint via `expo lint` |
| `npm run typecheck` | TypeScript, no emit |

CI runs `npm ci`, `npx patch-package`, `npx tsc --noEmit`, then publishes an EAS
update or builds the release APK (`.github/workflows/`).

## Project structure

```
src/
  app/          Expo Router screens — (tabs) holds Home, Search, Chat,
                Files, Library; pushed routes cover player, queue, lyrics,
                artist, playlist, charts, stats, settings, and the viewers
  api/          Network layer — jiosaavn.ts (DES-decrypted streams),
                youtube.ts (InnerTube), stream.ts, chat-ai.ts, web-search.ts
  state/        React Context providers and AsyncStorage stores — player
                engine, favorites, playlists, downloads, chat sessions,
                preferences, history, reset
  components/   Shared UI — track rows, mini-player, home/library blocks,
                assistant chat, file viewer, settings primitives
  hooks/        Search pipeline, home feed, picks, trending, now clock
  utils/        Search ranking, dedupe/merge, artwork cache/colors,
                lock-screen controls, stats summaries
  constants/    tokens.ts — the design system (colors, spacing, type)
modules/        recent-files — local Expo module (Android MediaStore)
scripts/        Offline API checks and search harnesses (`npx tsx`)
```

The Files tab relies on a local Expo module under `modules/recent-files`, so it
needs a development or release build — Expo Go does not include it. It lists
every document on the device — PDFs, Excel-style sheets, CSV, text, Word,
PowerPoint and other document formats — while leaving photos, music, videos and
archives out. PDF, sheet and text files open in the built-in viewer; Word,
PowerPoint and other document types are handed to an installed app through
`expo-intent-launcher`. It also registers PDFs for Android's "Open with" picker
and Share sheet; an incoming PDF is copied into app cache and opened in the
viewer. The local `plugins/with-pdf-intent-filters.js` plugin keeps those PDF
filters free of the development client's `exp+…` scheme, which would otherwise
stop `content://` files from matching. Both the MediaStore query and the intent
filters are native, so they only exist in a development or release build. Three
sample documents (two text files and a CSV) are bundled so the viewer can be
used before "All files access" is granted, including on web.

Path alias: `@/*` → `./src/*`.

## Data sources

- **JioSaavn** — primary catalogue and home feed; stream URLs are decrypted from the API's `encrypted_media_url`.
- **YouTube Music (InnerTube)** — secondary catalogue, all related/radio logic, and streaming fallback.

Both are undocumented public endpoints with no authentication and no user accounts. All app data (favorites, history, preferences) is stored on-device in AsyncStorage under `@music/*`.

## Search harnesses

Ranking changes can be evaluated offline with the scripts in `scripts/`:

```bash
npx tsx scripts/search-sim.mts
npx tsx scripts/search-compare.mts
```

`tsx` is not a project dependency — install it first (`npm i -D tsx`) or run through `npx`.
