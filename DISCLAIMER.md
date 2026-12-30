# Disclaimer & Educational-Use Notice

Eeshara is a **personal educational study project and interview showcase**,
built with AI-assisted ("vibe") coding. It was created to learn Expo, React
Native, TypeScript, mobile UI engineering and API integration, and to show how
far a single developer working with an AI coding agent can take a real app. It
is not a commercial product and is not intended for production use.

## No affiliation or endorsement

This project is not affiliated with, endorsed by, sponsored by, or connected to
JioSaavn, YouTube, Google, or any other music service, label, artist, or
rights-holder. All product names, logos, artwork, music and trademarks are the
property of their respective owners.

## No media hosted or distributed

Eeshara does not host, store, or distribute any music, artwork, lyrics or
other media. Playback is streamed directly from third-party services through
their publicly reachable (but undocumented) endpoints. All media remains the
property of its respective owners.

Do not use this project to download, redistribute, re-upload, or commercially
exploit copyrighted content. The offline downloads feature is intended only
for personal, lawful use where permitted by the applicable service terms and
local law.

The Downloads tab also includes an optional BitTorrent client for magnet
links. Peer-to-peer downloads use your internet data and bandwidth and expose
your IP address to other peers; your network operator may monitor P2P traffic.
You are solely responsible for making sure you have the right to download any
file you add, and for complying with local law and the terms of the services
you use.

## Third-party services and APIs

- JioSaavn and YouTube Music (InnerTube) endpoints used here are undocumented
  and unofficial. They can change, rate-limit, or break at any time without
  notice.
- Your use of those services is governed by their own terms and policies.
- The public InnerTube key in `src/api/youtube.ts` belongs to YouTube's web
  client and is not a secret or personal credential.

## Security and privacy

- No API keys, passwords, or personal data are stored on a server. User
  preferences and any user-entered API keys are kept on-device
  (`AsyncStorage` / `expo-secure-store`).
- Never commit `.env` files, `.secrets/`, keystores, or personal media. See
  `SECURITY.md` for reporting vulnerabilities.

## No warranty

The source code is provided "AS IS", without warranty of any kind, under the
[MIT License](LICENSE). The author is not liable for any misuse, data loss,
service disruption, or legal consequence arising from use of this project.

## Your responsibility

You are responsible for ensuring that your use of this project complies with
all applicable laws and the terms of service of any third-party platform you
connect to. If you do not agree, do not use the project.
