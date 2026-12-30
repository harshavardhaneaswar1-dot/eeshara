# Eeshara

> **Interview showcase — AI-assisted ("vibe") coding.** Eeshara is a personal study project built end-to-end with AI pair-programming to demonstrate product thinking, app architecture and shipping. It is not affiliated with JioSaavn, YouTube or Google, does not host or distribute any media, and is not intended for production or commercial use. See [DISCLAIMER.md](DISCLAIMER.md).

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Expo SDK 58](https://img.shields.io/badge/Expo-SDK%2058-000020.svg?logo=expo&logoColor=white)](https://expo.dev)
[![React Native](https://img.shields.io/badge/React%20Native-0.88-61DAFB.svg?logo=react&logoColor=white)](https://reactnative.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

An Expo (SDK 58) Android-first music and file app. Streams from two catalogues - JioSaavn and YouTube Music - with combined search, an up-next queue, favorites, saved playlists, downloads, an in-app video player, a sleep timer, document viewing, Gemini Live voice chat, and an AI assistant with persistent memory, document RAG, semantic search and conversation intelligence.

<p align="center">
  <img src="docs/screenshots/home.png" width="240" alt="Home feed with history, downloads and top songs" />
  <img src="docs/screenshots/player.png" width="240" alt="Now playing screen with YouTube playback and queue" />
  <img src="docs/screenshots/charts.png" width="240" alt="Top charts screen" />
</p>

## Project highlights

- Combined music catalogue search across JioSaavn and YouTube Music.
- Playback queue, favourites, saved playlists and sleep timer.
- Lyrics, document viewing and an AI assistant.
- A built-in BitTorrent client on the Downloads tab (magnet links, per-file selection, pause/resume/cancel) that writes files to shared storage. It uses your data plan and bandwidth; only download content you have the legal right to download.
- Local device storage for personal app data; no user-account backend.
- Native Android module and documented CI / EAS update workflow.

## About this project

This repository is an interview showcase for AI-assisted development. The goal
was to see how far one developer working with an AI coding agent could take a
real app: a dual-catalogue music player with native Android modules, a document
viewer, an AI assistant, OTA updates and CI.

Every change was reviewed, typechecked (`npx tsc --noEmit`), linted
(`npx expo lint`) and exercised on a physical Android device. The app ships
JavaScript updates through EAS Update to installed builds, and the release APK
is built in GitHub Actions.

It is intentionally **not** production software: the catalogue endpoints are
unofficial, there are no accounts or backend, and the code is shared for
learning and review.

## Requirements

- Node 20+
- npm (or yarn/pnpm/bun)

## Getting started

```bash
npm install
npx expo start
```

Then press `a` for Android, `i` for iOS, or `w` for web. A development build (`npx expo run:android|ios`) is required for anything beyond Expo Go.

## Environment

Copy `.env.example` to `.env` for local overrides (`.env` is gitignored):

| Variable | Default | Used by |
| --- | --- | --- |
| `EXPO_PUBLIC_WEB_PROXY` | `http://localhost:8083` | Web only — base URL of the local proxy (`npm run proxy`) |

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Start the Expo dev server |
| `npm run android` / `ios` / `web` | Start on a specific platform |
| `npm run lint` | ESLint via `expo lint` |
| `npm run typecheck` | TypeScript, no emit |
| `npm run test:ai` | Offline AI intelligence regression tests |

CI runs `npm ci`, `npx patch-package`, `npm run test:ai`, `npx tsc --noEmit`,
then publishes an EAS update or builds the release APK (`.github/workflows/`).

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
  intelligence/ AI memory, embeddings, RAG, conversation retrieval,
                compression and context optimization
  utils/        Search ranking, dedupe/merge, artwork cache/colors,
                lock-screen controls, stats summaries
  constants/    tokens.ts — the design system (colors, spacing, type)
docs/           Architecture notes, including AI_INTELLIGENCE_ENGINE.md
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

The viewer's **Add to AI** action feeds the assistant's local knowledge base.
Text-like files, CSV, XLSX, DOCX and PDFs are supported. PDFs are split into
six-page batches and read by Gemini (including OCR for scanned pages), then the
extracted text is embedded with Gemini Embedding 2 and stored on-device with
page labels. PDF indexing needs internet and a Gemini API key and supports up
to 100 pages and 14 MB per file.

Path alias: `@/*` → `./src/*`.

## Data sources

- **JioSaavn** — primary catalogue and home feed; stream URLs are decrypted from the API's `encrypted_media_url`.
- **YouTube Music (InnerTube)** — secondary catalogue, all related/radio logic, and streaming fallback.

Both are undocumented public endpoints with no authentication and no user accounts. All app data (favorites, history, preferences) is stored on-device in AsyncStorage under `@music/*`.

The app does not host or distribute any media; playback is streamed from those third-party services. This is a personal educational study project, is not affiliated with JioSaavn or YouTube, and all music, artwork and trademarks belong to their respective owners. See [DISCLAIMER.md](DISCLAIMER.md) for the full notice.

## Search harnesses

Ranking changes can be evaluated offline with the scripts in `scripts/`:

```bash
npx tsx scripts/search-sim.mts
npx tsx scripts/search-compare.mts
```

`tsx` is not a project dependency — install it first (`npm i -D tsx`) or run through `npx`.

## License

[MIT](LICENSE) © 2026 Eeshara.

The license covers this project's source code only. It does not grant rights to any music, artwork or other media streamed from third-party services. See [DISCLAIMER.md](DISCLAIMER.md) for the educational-use notice.
