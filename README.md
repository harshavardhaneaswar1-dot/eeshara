# Eeshara

An Expo (SDK 57) music app for Android, iOS, and web. Streams from two catalogues — JioSaavn and YouTube Music — with a combined search, an up-next "radio" queue, favorites, saved playlists, and a sleep timer.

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

Type checking is not wired to a script — run it directly:

```bash
npx tsc --noEmit
```

## Project structure

```
src/
  app/          Expo Router screens (flat stack: index → setup → home,
                plus charts, playlist, settings, and player/queue modals)
  api/          Network layer — jiosaavn.ts (DES-decrypted streams),
                youtube.ts (InnerTube), stream.ts, related.ts, playlist-link.ts
  state/        React Context providers — player engine, favorites,
                saved playlists, preferences, history, reset
  components/   Shared UI (track rows, mini-player, home/library blocks)
  hooks/        Search pipeline, home feed, picks, theme
  utils/        Search ranking, dedupe/merge, artwork color extraction
  constants/    tokens.ts — the design system (colors, spacing, type)
scripts/        Offline search-quality harnesses (run with `npx tsx`)
```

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
