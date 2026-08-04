# Pi Companion protocol v1

Status: Implemented through delivery slice 3

Transport: UTF-8 JSON messages over one authenticated WebSocket

This document is the canonical wire contract through delivery slice 3. Because the MVP is unreleased, slice 3 revises protocol v1 in lockstep across the extension and app to add optional bounded tool detail and ordered historical tool cards in snapshots; a protocol v2 is not required. Later slices may add the message types already reserved in `docs/design.md`, but must retain the versioned envelope and authentication ordering.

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

`session.snapshot` is an allowlisted active-branch projection. It includes session metadata, run state, and recent ordered user/assistant message and tool-card items. Historical cards are reconstructed from stored assistant tool-call blocks using the same allowlisted projector as live cards. Stored tool results contribute only correlation ID and success/failure state; their content and details are ignored. The snapshot never contains thinking, images, file contents, stdout/stderr, diffs, raw tool arguments/results, prompts, usage, or provider payloads.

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
    "items": [
      {
        "kind": "message",
        "message": {
          "id": "pi-entry-id",
          "role": "user",
          "text": "Visible user text only",
          "timestamp": 1234567890
        }
      },
      {
        "kind": "tool",
        "tool": {
          "toolCallId": "pi-tool-call-id",
          "name": "read",
          "title": "Read file",
          "summary": "secret.txt",
          "detail": "/Users/example/Documents/private/secret.txt",
          "status": "succeeded"
        }
      }
    ],
    "truncated": false
  }
}
```

The snapshot is limited to the newest 100 projected items and 256 KiB of allowlisted UTF-8 message/tool text, setting `truncated` when older content is omitted. Each projected message is limited to 64 KiB; each tool detail remains limited to 4 KiB. Tool cards retain assistant source order. A card is `succeeded` or `failed` when a matching stored tool result exists and otherwise `running`. A fresh snapshot is sent after every successful authentication.

## Live read-only session events

After `pair.accepted` and `session.snapshot`, the host sends allowlisted lifecycle events in Pi order. Host-generated live message IDs correlate `message.started`, zero or more `message.delta` events, and `message.completed`; they are opaque to the app and need only remain stable for that live lifecycle.

Message lifecycle events project only visible user and assistant text. Thinking blocks, images, tool-call blocks, tool results, provider fields, usage, and raw Pi event objects are never included in message payloads; tool activity uses the separate allowlisted card shape. Assistant text across a live message is capped at 64 KiB of UTF-8 text.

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

## Live tool events

Slice 3 projects Pi `tool_execution_start` and `tool_execution_end` events into compact-by-default cards. A known projector may add one bounded `detail` string containing a full path or command. The extension never serializes a raw tool event, complete argument object, partial result, or final result. `tool_execution_update` and tool-result message content are not transmitted.

Pi may execute sibling tools in parallel. Starts arrive in assistant source order, while completions may arrive in completion order. The app correlates each completion with its existing card by `toolCallId`; it does not reorder cards when parallel tools finish.

The same allowlisted card shape is used in the ordered session snapshot, so pairing after tools have run restores their cards. Live starts and completions continue to correlate by `toolCallId` without reordering parallel tools.

### `tool.started` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "tool.started",
  "timestamp": 1234567890,
  "payload": {
    "toolCallId": "pi-tool-call-id",
    "name": "read",
    "title": "Read file",
    "summary": "secret.txt",
    "detail": "/Users/example/Documents/private/secret.txt",
    "status": "running"
  }
}
```

### `tool.completed` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "tool.completed",
  "timestamp": 1234567890,
  "payload": {
    "toolCallId": "pi-tool-call-id",
    "name": "read",
    "title": "Read file",
    "summary": "secret.txt",
    "detail": "/Users/example/Documents/private/secret.txt",
    "status": "succeeded"
  }
}
```

`tool.completed.status` is `succeeded` or `failed`. Failed includes errors and cancellation reported by Pi's tool lifecycle. Result text and error details are not sent.

Payload rules:

- `toolCallId` is the opaque correlation ID and is limited to 128 UTF-8 bytes.
- `name` is Pi's normalized tool name, limited to 64 UTF-8 bytes.
- `title` is a compact display label, limited to 80 UTF-8 bytes.
- `summary` is a normalized single-line display string, may be empty, and is limited to 256 UTF-8 bytes.
- `detail` is optional, must be non-empty when present, and is limited to 4 KiB (4096 UTF-8 bytes). It contains only an allowlisted normalized full path or bash command.
- The payload has exactly the five required fields shown plus optional `detail`; any other field is invalid. File contents, stdout/stderr, diffs, tool results, raw argument objects, dedicated credentials, images, and provider data are prohibited.

Allowlisted built-in projections:

- `read`: compact path and optional line range in `summary`, absolute path in `detail`; never file contents.
- `write`: compact path in `summary`, absolute path in `detail`; never written content.
- `edit`: compact path and edit count in `summary`, absolute path in `detail`; never old/new text, patch, or diff.
- `bash`: a command preview in `summary` and bounded full command in `detail`; never stdout or stderr. The status reports running/success/failure.
- `grep` / `find`: short pattern and compact path summary, with absolute path detail when a path is supplied; never matches or result paths.
- `ls`: compact path summary and absolute path detail; never directory entries.
- unknown/custom tools: normalized name/title and status only; `summary` is empty and `detail` is absent.

Project paths use project-relative summaries. Paths outside the Pi working directory use a compact basename summary and may be transmitted as absolute paths in `detail`. The app renders every card compactly by default and makes it pressable only when the summary is visually truncated and `detail` exists. Pressing replaces the clipped summary in the same text area with the complete transmitted detail; pressing again collapses it. There is no separate detail block, visible show/hide control, verbose-result message, or fetch-more message in protocol v1.

The 4 KiB bound prevents unlimited wire strings but does not make path/command detail non-sensitive. Absolute paths can reveal usernames and directory layouts, commands can contain inline credentials, and raw LAN `ws://` traffic remains plaintext. Dedicated credential fields remain prohibited, but the projector cannot reliably identify every credential embedded in shell syntax.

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
