# Pi Companion protocol v1

Status: Delivery slice 6 hardening in progress

Transport: UTF-8 JSON messages over one authenticated WebSocket

This document is the canonical wire contract through the implemented portion of delivery slice 6. Because the MVP is unreleased, slices 3 through 6 revise protocol v1 in lockstep across the extension and app; a protocol v2 is not required. Slice 3 added optional bounded tool detail and ordered historical tool cards in snapshots. Slice 4 added the explicitly allowlisted comment and abort commands plus correlated acknowledgements. Slice 5 added the generic permission-dialog projection and response command while leaving the existing permission extension as the sole decision authority. Slice 6 adds authenticated heartbeat messages while retaining the versioned envelope and authentication ordering.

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

## Resource limits

Before one controller authenticates, the host tracks at most eight concurrent pending sockets; excess sockets close with `4429`. After authentication, every client text message—including heartbeats, commands, and malformed attempts—counts against a fixed limit of 60 messages per 10-second window. Exceeding it closes with `4429`. Binary frames remain unsupported and close immediately.

Before queueing any host frame, the server checks the socket's existing buffered bytes plus the next serialized frame. If the total would exceed 4 MiB, it closes the slow controller with `4420` and force-terminates a stuck close handshake after a short grace period. The server does not retain an application-level event replay queue. Reconnection therefore receives a fresh snapshot rather than buffered missed events.

The handled interaction-command ID set remains capped at 256 IDs per authenticated controller. Authentication timers, heartbeat timers, forced-termination timers, rate counters, command IDs, and tracked sockets are cleared when their connection closes or the server stops.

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

## Heartbeats

Heartbeats begin only after `pair.accepted`. The app sends a `ping` every 15 seconds while the authenticated socket is active and expects the matching `pong` within 10 seconds. The host resets its 45-second controller-liveness deadline whenever it receives a valid authenticated client message. If that deadline expires, the host closes with code `4410`. A heartbeat timeout is a temporary connection failure rather than an authentication decision; slice 6 reconnection may re-authenticate with the same in-memory token while the host is still sharing.

Heartbeat timers are cancelled when the socket closes, the app explicitly unpairs, `/companion stop` runs, or the Pi session shuts down. Heartbeats never resolve dialogs or acknowledge interaction commands.

### `ping` (app to host)

```json
{
  "v": 1,
  "id": "client-heartbeat-id",
  "type": "ping",
  "timestamp": 1234567890,
  "payload": {}
}
```

### `pong` (host to app)

```json
{
  "v": 1,
  "id": "client-heartbeat-id",
  "type": "pong",
  "timestamp": 1234567890,
  "payload": {}
}
```

The `pong` envelope reuses the corresponding `ping` ID. A malformed heartbeat follows the normal protocol-error behavior and does not count as valid controller activity.

## Reconnection

Temporary network and heartbeat failures are retried only while the app is active. The app uses bounded exponential delays of 500 ms, 1 s, 2 s, 4 s, 8 s, and 8 s, then stops automatic retries and offers pairing again. Entering the background closes the active socket without discarding the in-memory pairing details; returning to the foreground starts an immediate reconnect. A full app restart still requires rescanning.

Every reconnect creates a new socket, sends a new `pair.request` with the same in-memory token, and receives a fresh `pair.accepted` plus authoritative `session.snapshot`. The app replaces its projected session state from that snapshot rather than replaying missed events. Consequently, only dialogs that remain pending reappear, while terminal-resolved dialogs are removed. Pending interaction commands are rejected on disconnect and are never silently retransmitted.

Automatic retries stop immediately after explicit app unpairing, authentication rejection (`4401`), another-controller rejection (`4403`), protocol mismatch (`4406`), invalid host protocol data (`1002`), slow-controller protection (`4420`), connection/rate limiting (`4429`), or host stop/shutdown (`1001`). Authentication timeout, abnormal network loss, and heartbeat timeout remain retryable while attempts and foreground state permit.

## Initial snapshot

`session.snapshot` is an allowlisted active-branch projection. It includes session metadata, run state, recent ordered user/assistant message and tool-card items, and any generic dialogs that are still pending. Historical cards are reconstructed from stored assistant tool-call blocks using the same allowlisted projector as live cards. Stored tool results contribute only correlation ID and success/failure state; their content and details are ignored. The snapshot never contains thinking, images, file contents, stdout/stderr, diffs, raw tool arguments/results, prompts, usage, or provider payloads.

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
    "dialogs": [],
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

`runState` is `idle`, `running`, or `waiting-for-input`. The host emits `running` on `agent_start` unless a dialog is pending, reports the state derived from `ctx.isIdle()` on `agent_settled`, and emits `waiting-for-input` while one or more Companion dialogs are pending. Resolving the final dialog restores the state derived from `ctx.isIdle()`.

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

## Permission dialogs

Slice 5 mirrors dialogs from cooperating in-process producers through `pi.events`. The first producer is the existing permission system. Companion does not intercept tools, evaluate permission rules, modify approval caches, or write permission logs.

Up to 32 dialog requests are kept in creation order. Additional requests remain terminal-only. The app displays only the first pending request and the host rejects a response to a later request. The terminal prompt remains open as a fallback; the first valid terminal or phone response wins exactly once. A phone disconnect does not resolve a dialog. A fresh authenticated snapshot includes only requests that are still pending.

### `dialog.opened` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "dialog.opened",
  "timestamp": 1234567890,
  "payload": {
    "dialogId": "producer-dialog-id",
    "kind": "select",
    "title": "Permission required\n\nThe agent wants to run `pnpm test`\n\nAllow this action?",
    "options": [
      { "label": "Yes", "value": "Yes" },
      { "label": "No", "value": "No" },
      { "label": "Explain", "value": "Explain" }
    ]
  }
}
```

`kind` is `select`, `confirm`, `input`, or `editor`. Selection/confirmation dialogs contain one to 32 exact producer-supplied `{ label, value }` options; values are strings or booleans. Input/editor dialogs omit `options` and may contain `prefill` and `placeholder`. `message`, `prefill`, and `placeholder` are optional. Companion mirrors labels and values without inferring their semantics.

Bounds are measured in UTF-8 bytes: `dialogId` 128 bytes, `title` 16 KiB, `message` 8 KiB, `prefill` and phone input 8 KiB, and each option label/value or placeholder 1 KiB. A malformed or oversized in-process request is not projected and its terminal fallback continues normally. Callback/responder objects never cross the WebSocket.

The initial permission producer currently emits its exact `Yes` / `No` / `Explain` approval selection, external-directory `Yes` / `No` selection, and denial alternative text input.

### `dialog.resolved` (host to app)

```json
{
  "v": 1,
  "id": "host-generated-id",
  "type": "dialog.resolved",
  "timestamp": 1234567890,
  "payload": { "dialogId": "producer-dialog-id" }
}
```

This closes a request resolved from either terminal or phone. Resolved requests are removed from pending snapshots and cannot be answered again.

### `dialog.respond` (app to host)

```json
{
  "v": 1,
  "id": "client-command-id",
  "type": "dialog.respond",
  "timestamp": 1234567890,
  "payload": {
    "dialogId": "producer-dialog-id",
    "value": "Yes"
  }
}
```

The value must exactly match a selection option, or be a string of at most 8 KiB for input/editor requests. An empty input string is valid and preserves the permission system's existing “leave empty to just block” behavior. Unknown, stale, duplicate, out-of-order, or mismatched responses are rejected without deciding the request.

## Interaction commands

After authentication, the controller may send only the interaction commands below. Comments and aborts are applied through Pi's existing `pi.sendUserMessage()` and `ctx.abort()` APIs; dialog responses are relayed to the producer's in-process one-shot responder. Companion does not expose a generic Pi command, slash-command, tool, or permission endpoint. Command acceptance never inserts transcript content directly. Projected Pi message and session-state lifecycle events remain the source of truth for the app transcript and run state.

Command IDs are non-empty strings of at most 128 characters. The controller creates a new ID for every command. The host remembers a bounded set of recently handled IDs for the active controller and rejects a duplicate without applying it again.

### `comment.send` (app to host)

```json
{
  "v": 1,
  "id": "client-command-id",
  "type": "comment.send",
  "timestamp": 1234567890,
  "payload": {
    "text": "Please focus on the failing test",
    "mode": "auto"
  }
}
```

Rules:

- `text` must contain at least one non-whitespace character and is limited to 8 KiB (8192 UTF-8 bytes). It is passed as user text without truncation or reinterpretation.
- `mode` is exactly `auto`, `steer`, or `followUp`.
- When Pi is idle, every mode sends an immediate normal user message and starts a turn.
- When Pi is busy, `auto` and `steer` use Pi's `steer` delivery behavior; `followUp` uses Pi's `followUp` delivery behavior.
- The mobile primary action uses `auto`, so a busy-session comment defaults to steering. The explicit secondary action uses `followUp`.

### `run.abort` (app to host)

```json
{
  "v": 1,
  "id": "client-command-id",
  "type": "run.abort",
  "timestamp": 1234567890,
  "payload": {}
}
```

The payload must be an empty object. If Pi is busy, Companion calls `ctx.abort()` and accepts the command. If Pi is already idle, the command is rejected without changing session state. Abort does not create a separate cancellation mechanism, clear the transcript, or synthesize completion state.

### `command.ack` (host to app)

Every valid `comment.send`, `run.abort`, or `dialog.respond` command receives one acknowledgement whose envelope `id` exactly matches the command ID:

```json
{
  "v": 1,
  "id": "client-command-id",
  "type": "command.ack",
  "timestamp": 1234567890,
  "payload": {
    "commandType": "comment.send",
    "status": "accepted",
    "message": "Steering comment queued."
  }
}
```

`commandType` is `comment.send`, `run.abort`, or `dialog.respond`; `status` is `accepted` or `rejected`. `message` is an optional, non-sensitive user-facing description limited to 512 characters. An acknowledgement reports whether the host accepted the command for application; it is not transcript or run-state data. Malformed envelopes/payloads and unknown message types receive `protocol.error` instead of `command.ack` and do not invoke Pi APIs.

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
