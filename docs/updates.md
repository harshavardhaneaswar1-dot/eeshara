# Over-the-air updates

Eeshara ships JavaScript and asset changes through **EAS Update**. The in-app
screen is `src/app/updates.tsx` (Settings → App updates). The GitHub workflow is
`.github/workflows/eas-update.yml`.

## How the pieces connect

| Piece | Where | Purpose |
|---|---|---|
| Update URL | `app.json` → `expo.updates.url` | Project the app checks |
| Channel | `app.json` → `expo.updates.requestHeaders` | `production` — the channel baked into APK builds |
| Runtime version | `app.json` → `expo.runtimeVersion.policy` | `appVersion`; updates only match builds on the same app version |
| Publish workflow | `.github/workflows/eas-update.yml` | Pushes to `master` publish to the `production` channel |
| In-app updater | `src/app/updates.tsx` | Checks, downloads and restarts into the newest update |

The CI APK workflow (`.github/workflows/android-apk.yml`) runs
`npx expo prebuild`. Because `requestHeaders["expo-channel-name"]` is set to
`production` in `app.json`, every APK built after this configuration checks the
`production` channel — even though it is built by GitHub Actions rather than
EAS Build.

## One-time setup

1. Create an Expo access token at <https://expo.dev/settings/access-tokens>.
2. Add it to the repository as the `EXPO_TOKEN` Actions secret
   (Settings → Secrets and variables → Actions).
3. Build and install one new APK from the Actions artifact. **APKs built before
   the channel header was added cannot receive updates**, because the channel is
   compiled into the native app.
4. Confirm the channel exists:
   `npx eas-cli channel:list` (the workflow creates it if missing).

## Daily flow

1. Commit and push to `master`.
2. GitHub Actions typechecks the project, then runs
   `eas update --channel production --environment production`.
3. The update is stored on the `production` branch.
4. On the next launch the installed app checks the channel, downloads the
   update in the background and applies it on a later restart. Users can also
   open **Settings → App updates** and tap **Check for updates**.
5. The Updates screen shows the running update ID, channel, runtime version and
   last check time, and offers **Restart & apply update** when one is pending.

If the workflow secret is unavailable, publish from a clean local tree instead:

```bash
npx eas-cli update --channel production --environment production --message "..." --platform android --non-interactive
```

The manual **EAS Live Update** workflow dispatch accepts `preview` or
`production`, so a build on the preview channel can be tested without touching
production users.

## What an update can and cannot change

- **Can ship:** JS, styles, images, fonts, copy, navigation, most bug fixes.
- **Cannot ship:** new native modules, permission changes, SDK upgrades, splash
  or icon changes. Those need a new APK and a bumped `version`
  (`runtimeVersion` is derived from `appVersion`).
- Updates are only served to builds with the same runtime version, platform and
  channel.

## Expo Go and development builds

Expo Go always loads JavaScript from the dev server, so `Updates.isEnabled` is
`false` there. The Updates screen detects that state and explains it instead of
showing a failed check. Test the real OTA flow with an installed release APK.

## Troubleshooting

- **"No updates available" on a new push** — check the Actions run; the
  workflow typecheck must pass before publishing.
- **Update publishes but the app never sees it** — confirm the installed APK was
  built after the channel header was added and that its app version matches.
- **A native change broke the app** — OTA cannot fix native code. Ship a new APK
  with a higher `app.json` version.
