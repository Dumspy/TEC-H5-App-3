# Pi Companion protocol v1

Status: Implemented through delivery slice 2

Transport: UTF-8 JSON messages over one authenticated WebSocket

This document is the canonical wire contract for delivery slices 1 and 2. Later slices may add the message types already reserved in `docs/design.md`, but must retain the versioned envelope and authentication ordering.

## Pairing payload

The terminal QR code and manual value contain the same URI:

```text
pi-companion://pair?v=1&endpoint=<percent-encoded-ws-url>&token=<base64url-token>&session=<session-id>
```

Rules:

- `v` is exactly `1`.
- `endpoint` is a `ws://` URL with a private IPv4 LAN address or an IPv4 Tailscale CGNAT address and an explicit port.
- `token` is 32 random bytes encoded as unpadded base64url (43 characters).
- `session` is a non-secret display hint/identifier.
- No session content, path, prompt, credential, or provider key is included.

## Envelope

Every WebSocket message is one JSON object:

```json
{
  "v": 1,
  "id": "message-or-command-id",
  "type": "event.or.command",
  "timestamp": 1234567890,
  "payload": {}
}
```

`timestamp` is Unix time in milliseconds. Unknown versions, unknown types, binary frames, and malformed payloads are rejected. The server accepts at most 16 KiB per client frame during this slice.

## Authentication

1. The server sends no session data when a socket opens.
2. The app sends `pair.request` as its first message within 10 seconds.
3. The server compares the supplied token in constant time.
4. The first authenticated controller receives `pair.accepted`, then `session.snapshot`.
5. Invalid authentication closes with code `4401`; timeout uses `4408`; version mismatch uses `4406`.
6. A controller cannot silently displace an authenticated controller; additional sockets close with `4403`.
7. Reconnecting requires another `pair.request` with the same in-memory token. A Pi session replacement or extension shutdown invalidates the token and server.

### `pair.request` (app to host)

```json
{
  "v": 1,
  "id": "client-generated-id",
  "type": "pair.request",
  "timestamp": 1234567890,
  "payload": { "token": "43-character-base64url-token" }
}
```

### `pair.accepted` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "pair.accepted",
  "timestamp": 1234567890,
  "payload": { "sessionId": "pi-session-id", "protocolVersion": 1 }
}
```

## Initial snapshot

`session.snapshot` is an allowlisted active-branch projection. It includes session metadata, run state, and recent user/assistant text only. It never contains thinking, images, tool arguments/results, filesystem paths, prompts, usage, or provider payloads.

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "session.snapshot",
  "timestamp": 1234567890,
  "payload": {
    "session": {
      "id": "pi-session-id",
      "name": "optional session name",
      "host": "computer display name"
    },
    "runState": "idle",
    "messages": [
      {
        "id": "pi-entry-id",
        "role": "user",
        "text": "Visible user text only",
        "timestamp": 1234567890
      }
    ],
    "truncated": false
  }
}
```

The snapshot is limited to the newest 100 projected messages and 256 KiB of UTF-8 text, setting `truncated` when older content is omitted. Each projected message is limited to 64 KiB of UTF-8 text. A fresh snapshot is sent after every successful authentication.

## Live read-only session events

After `pair.accepted` and `session.snapshot`, the host sends allowlisted lifecycle events in Pi order. Host-generated live message IDs correlate `message.started`, zero or more `message.delta` events, and `message.completed`; they are opaque to the app and need only remain stable for that live lifecycle.

Only visible user and assistant text is projected. Thinking blocks, images, tool calls, tool results, provider fields, usage, and raw Pi event objects are never included. Assistant text across a live message is capped at 64 KiB of UTF-8 text.

### `session.state` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "session.state",
  "timestamp": 1234567890,
  "payload": { "runState": "running" }
}
```

`runState` is `idle`, `running`, or `waiting-for-input`. Slice 2 emits `running` on `agent_start` and the state reported by `ctx.isIdle()` on `agent_settled`. `waiting-for-input` is reserved for the dialog integration in slice 5.

### `message.started` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "message.started",
  "timestamp": 1234567890,
  "payload": {
    "message": {
      "id": "live-message-id",
      "role": "assistant",
      "text": "",
      "timestamp": 1234567890
    }
  }
}
```

`role` is `user` or `assistant`. A user start contains its complete visible text. An assistant start may have empty text while waiting for its first visible text delta. Image-only user messages are omitted.

### `message.delta` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "message.delta",
  "timestamp": 1234567890,
  "payload": {
    "messageId": "live-message-id",
    "delta": "Visible assistant text",
    "timestamp": 1234567890
  }
}
```

Only Pi `text_delta` events are projected. Thinking and tool-call deltas are ignored. The payload timestamp is the original message timestamp and allows the app to recover a stream if its start event was missed.

### `message.completed` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "message.completed",
  "timestamp": 1234567890,
  "payload": {
    "messageId": "live-message-id",
    "text": "Complete visible message text",
    "status": "completed"
  }
}
```

The completion `text` is the authoritative final visible text and replaces any accumulated app text. `status` is `completed`, `aborted`, or `failed`. Provider error details are not transmitted.

## Errors

The host may send `protocol.error` before closing:

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "protocol.error",
  "timestamp": 1234567890,
  "payload": {
    "code": "invalid_message",
    "message": "Human-readable non-sensitive description",
    "supportedVersion": 1
  }
}
```

Protocol errors never include tokens or raw Pi event data.
