# Security Policy

## Supported versions

This is an educational study project. Only the latest commit on `master`
receives fixes.

## Reporting a vulnerability

Please report security issues **privately**:

1. Go to the repository's **Security** tab → **Report a vulnerability**
   (GitHub private vulnerability reporting), or open a draft security advisory.
2. Do **not** open a public GitHub issue for security problems.
3. Include steps to reproduce, the affected file or route, and the impact.
   Do not attach real API keys, tokens, keystores, or personal data.

This is a personal project, so responses are best-effort.

## Secrets and credentials

- `.env*`, `.secrets/`, keystores, and local notes are gitignored. If you find
  a committed secret, report it privately and rotate it immediately.
- The YouTube InnerTube key in `src/api/youtube.ts` is the public web-client
  key, not a personal credential.
- User-entered API keys are stored on-device with `expo-secure-store` and are
  never sent anywhere except the service they belong to.
- The app has no backend server and no user accounts.

## Out of scope

- Vulnerabilities in third-party services (JioSaavn, YouTube, etc.)
- Issues in Expo Go or development builds already fixed upstream
- The `android/` and `ios/` folders (generated locally, not tracked)
