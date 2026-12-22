# Eeshara Jam server (MVP)

A small Go/WebSocket coordination server for Eeshara Jam. It coordinates room membership, a shared queue and host playback commands. **It never receives, proxies or redistributes audio.** Each Eeshara client resolves its own JioSaavn or YouTube stream locally.

## Run locally

Requires Go 1.23+.

```sh
cd jam-server
go mod tidy
go run .
```

The health endpoint is `http://localhost:8080/health`; WebSocket endpoint is `ws://localhost:8080/ws`. Set `PORT` to change the port.

## Initial protocol

Send JSON messages over `/ws`:

- `{"type":"CREATE_ROOM","displayName":"Host"}`
- `{"type":"JOIN_ROOM","roomCode":"ABC234","displayName":"Guest"}`
- `{"type":"PLAY","track":{"source":"jiosaavn","sourceId":"...","title":"...","artist":"...","duration":210}}`
- `{"type":"PAUSE","position":32.5}`
- `{"type":"SEEK","position":80}`
- `{"type":"QUEUE_ADD","track":{"source":"youtube","sourceId":"VIDEO_ID","title":"...","artist":"...","duration":210}}`

The server responds with `ROOM_CREATED`, `ROOM_STATE`, playback events, or `ERROR`. Every event carries a monotonically increasing room sequence. Playback events include a server timestamp in milliseconds.

## Current MVP limits

- Room state is in memory; a server restart ends all rooms.
- No account authentication, invite-token security, persistent reconnect identity, queue remove/reorder, next-track command, voting, chat, or host handoff yet.
- WebSocket origin checking is permissive for local development. **Do not expose this server publicly as-is.** Before deployment, add an origin allowlist, room rate limits, authenticated/unguessable room invitations, heartbeat/presence expiry, bounded payload validation, TLS/WSS and persistent storage.
- Playback timestamps and sequence numbers are the first synchronization layer. Client-side clock offset, buffering readiness, drift correction and reconnect recovery still need to be implemented in the app.

This is a coordination prototype, not a production-ready public service.
