# Pi Companion — Overall Design

Status: Accepted baseline  
Target: Expo SDK 54 / React Native 0.81 / Pi 0.83

## 1. Purpose

Pi Companion is a small mobile controller for one active Pi terminal session.

The user starts pairing from Pi, scans a QR code with the Expo app, and then follows the session over a direct WebSocket connection. The app is intentionally a companion, not a replacement terminal or a complete Pi client.

### Product interaction principle

The app should feel like an extension of Pi. Preserve Pi's ordering, dialog options, input ownership, command semantics, and state transitions. Mobile may improve layout, touch targets, readability, and navigation, but must not silently reinterpret Pi behavior. Tool cards remain compact by default. Only a visually truncated summary may expand locally, replacing its clipped text in place with an already-transmitted, bounded full path or command. There is no separate detail block or visible show/hide control. This presentation exception never exposes raw tool output and never requests additional data.

## 2. MVP goals

The first version should let one user:

1. Run a Pi slash command to start pairing.
2. Scan the displayed QR code from the mobile app.
3. See the current active conversation and new assistant text as it streams.
4. See compact tool activity without receiving full tool output.
5. Add a text comment to the session.
6. Send a comment as an immediate message when idle or as steering/follow-up input while Pi is running.
7. Abort the current run.
8. View and answer the existing permission system's yes/no/option/text dialogs from the app.
9. See connection, running, waiting-for-input, and disconnected states.

## 3. Explicit non-goals for the MVP

- Running Pi itself on the phone.
- A cloud account, relay, or backend service.
- Controlling multiple Pi hosts or sessions at once.
- Reproducing Pi's complete TUI.
- Exposing arbitrary shell commands or arbitrary Pi commands remotely.
- Reimplementing permission rules, approval caching, or permission logging inside Companion.
- Sending model thinking/reasoning blocks to the phone.
- Sending file contents, stdout/stderr, diffs, tool results, images, raw tool arguments, or complete custom-tool payloads. Bounded allowlisted full paths and bash commands are the deliberate exceptions, and may include absolute paths outside the project.
- Browsing or switching historical sessions.
- Remote `/new`, `/resume`, `/model`, `/settings`, or `/tree` support.
- A hosted public-internet relay or direct exposure to the public internet. Reachable LAN and user-managed Tailscale connections are supported.

## 4. What currently exists

### `app/`

- A standard `create-expo-app` starter using Expo SDK `~54.0.35`.
- React Native `0.81.5`, React `19.1`, Expo Router `~6.0.24`, TypeScript strict mode, and pnpm.
- The default two-tab example UI is still present.
- `expo-camera`, `expo-build-properties`, and secure persistence are not installed.

### `extension/`

- The directory exists but is empty.

### Repository

- There is no root workspace joining the app and extension.
- The app currently owns its lockfile and workspace configuration.

## 5. Proposed user flow

### Pairing

1. The extension is installed or loaded in Pi.
2. The user runs `/companion`.
3. The extension starts a session-scoped WebSocket server on an available port.
4. If more than one suitable reachable address exists, Pi asks the user which interface to expose, including LAN and Tailscale addresses.
5. Pi displays a terminal QR code and a short manual pairing string.
6. The app opens its scanner, requests camera permission, and scans the code.
7. The app opens the WebSocket and sends the bearer pairing token as its first protocol message.
8. After authentication, the extension sends an active-branch snapshot followed by live events.
9. Pi replaces the QR widget with a compact “controller connected” status.

### Following a session

- User and assistant text appears in chronological order.
- Assistant text is appended from text-delta events.
- Historical tool calls from the active-branch snapshot and new live tool calls appear as compact-by-default status cards in Pi order. A card is pressable only when its summary is visually truncated and the host already transmitted bounded detail. Pressing replaces the clipped summary in the same text area with the full path or command; pressing again collapses it. There is no visible show/hide label or fetch-more request.
- A reconnecting/disconnected banner is always visible when applicable.
- The app follows the newest item unless the user has intentionally scrolled upward.

### Commenting

- If Pi is idle, a comment is sent as a normal user message.
- If Pi is running, the default action is a steering message.
- The UI may offer a secondary “after current run” action for a follow-up message.
- The app waits for a command acknowledgement; the normal Pi message event remains the source of truth for transcript display.

### Permission dialogs

- The existing permission system remains responsible for deciding when approval is required.
- At the point where it currently calls `ctx.ui.select()` or `ctx.ui.input()`, it publishes a typed dialog request on Pi's shared `pi.events` bus.
- Companion listens for that request and mirrors it to the connected app.
- The permission system also opens its existing terminal prompt as a fallback.
- The app mirrors the dialog one-to-one—kind, title, message, options, labels, values, prefill/placeholder—and returns the selected value with the dialog ID. Companion does not rename or reinterpret options.
- Dialogs follow Pi's sequential interaction model: queue them in creation order, show one active dialog at a time, and do not allow answering later dialogs out of order. The UI may show a pending count.
- The first valid phone or terminal response wins; the other surface is dismissed or marked resolved.
- The permission system—not Companion—applies the decision, updates its session approval cache, sends explanation/alternative prompts, and writes its audit log.

## 6. High-level architecture

```text
┌──────────────────────────────┐   trusted LAN/Tailscale  ┌──────────────────────────┐
│ Pi interactive process       │◄──── WebSocket v1 ─────►│ Expo / React Native app  │
│                              │                         │                          │
│ Companion Pi extension       │                         │ Camera QR pairing        │
│ - slash commands             │                         │ Connection service       │
│ - Pi lifecycle hooks         │                         │ Reducer-backed state     │
│ - event projection/redaction │                         │ Conversation UI          │
│ - permission dialog bridge   │                         │ Dialog UI + composer     │
│ - WebSocket server           │                         │                          │
└──────────────────────────────┘                         └──────────────────────────┘
```

There is no backend in the MVP. The phone initiates the connection to the computer using either a reachable LAN address or a Tailscale address carried by the QR code.

## 7. Pi extension design

### Lifecycle

Pi documentation says long-lived sockets must not start in the extension factory. Therefore:

- Register hooks and commands in the factory.
- Start the server only from `/companion`.
- Make startup idempotent.
- Close the server, clients, pending dialogs, and timers on `session_shutdown`.
- Require pairing again after reload, session replacement, fork, or process restart for the MVP.

### Relevant Pi APIs/events

- `registerCommand()` for `/companion`; `/companion stop` stops sharing.
- `session_start` / `session_shutdown` for session-scoped state.
- `message_start`, `message_update`, and `message_end` for transcript streaming.
- `tool_execution_start` and `tool_execution_end` for compact tool cards.
- `agent_start`, `agent_settled`, and `ctx.isIdle()` for run state.
- `pi.sendUserMessage()` for comments, steering, and follow-ups.
- `ctx.abort()` for stopping the active run.
- `ctx.sessionManager.getBranch()` for initial active-branch synchronization.
- `ctx.ui.setWidget()` and `ctx.ui.setStatus()` for QR/connection feedback.
- `pi.events` for a typed inter-extension bridge to the existing permission system.

### Existing permission-system integration

The current permission extension already owns the relevant `tool_call` interception, matching rules, session approvals, logging, and terminal prompts. Companion must not duplicate that logic.

Pi does not expose a generic event after `ctx.ui.select()` or `ctx.ui.input()` has been created. Instead, the permission extension will use a small dialog broker at its prompt creation points:

1. Create a typed generic request with a unique ID, kind (`select`, `confirm`, `input`, or `editor`), title/message, exact options and values, prefill/placeholder, and a one-shot response callback.
2. Emit `companion:dialog:request` through `pi.events`.
3. Open the existing terminal prompt with an `AbortSignal`.
4. Race the terminal response against the remote response.
5. Accept only the first valid response and abort/dismiss the other surface.
6. Emit `companion:dialog:resolved` so the phone can close stale UI.
7. Continue the existing permission code with the selected value.

Companion listens to the internal request, sends a serializable `dialog.opened` message to the phone, and invokes the local one-shot callback when `dialog.respond` returns. Callbacks are never serialized over WebSocket.

If Companion is absent, no phone is paired, or the phone disconnects, the terminal permission prompt continues to work exactly as it does now. A disconnect must never implicitly approve or deny an action.

The bridge is generic and mirrors producer-supplied dialogs one-to-one without understanding their semantics. Its first producer is the permission system, covering the current `Yes` / `No` / `Explain` selection, external-directory confirmation, and follow-up “What should I do instead?” input. The permission system remains the sole authority that applies and logs the result.

The generic limitation still exists for unrelated extensions: without their cooperation, Companion cannot capture arbitrary `ctx.ui` calls after creation. Monkey-patching `ctx.ui` is explicitly rejected.

Pi's built-in interactive commands are also not generally invokable by sending their slash text through `pi.sendUserMessage()`. Remote commands must be implemented deliberately with safe extension APIs.

## 8. Mobile app design

### Screens

The default tabs should be replaced with a small stack:

1. **Pair screen**
   - explanation
   - scan button/camera view
   - camera permission states
   - manual pairing entry for simulator/debug use
   - validation and connection errors

2. **Session controller screen**
   - session/host title
   - connection and run-state indicator
   - conversation list
   - compact-by-default tool cards with in-place expansion only for visually truncated summaries that have bounded detail
   - active dialog
   - comment composer
   - stop action while running
   - while a dialog is active, match Pi terminal behavior: keep transcript viewing and abort available, but disable the composer until the dialog resolves

### State management

Use React Context plus `useReducer`; Redux/Zustand is unnecessary for this scope.

Suggested state slices:

- connection: `unpaired | connecting | authenticating | connected | reconnecting | disconnected`
- session metadata
- ordered conversation/tool items
- run state: `idle | running | waiting-for-input`
- active dialog
- pending outbound commands and acknowledgements

An active dialog follows Pi terminal interaction semantics: it owns normal input, so the comment composer is disabled. The transcript remains viewable and abort remains available.

The WebSocket should live in one connection service/provider rather than in screen components. Incoming text deltas should be buffered briefly before reducer dispatches to avoid rerendering the whole list for every tiny token chunk.

### Expo dependencies

Required for the proposed iOS MVP:

- `expo-camera` for QR scanning. SDK 54 provides `CameraView`, `useCameraPermissions`, and QR-only `barcodeScannerSettings`; it is supported in Expo Go.

No WebSocket package is required because React Native 0.81 provides the global `WebSocket` API.

The pairing token remains in memory. Temporary disconnects and app backgrounding can reconnect, but a full app or Pi restart requires rescanning. `expo-secure-store` is not needed for the MVP.

The code should remain platform-neutral where practical. Android support can be added later; its native build will also need `expo-build-properties` with `usesCleartextTraffic` while using `ws://`.

### Native configuration to validate

- Camera config plugin and camera usage text.
- iOS `NSLocalNetworkUsageDescription` for direct LAN connections.
- A focused device spike is required to determine the narrowest iOS ATS configuration that reliably permits dynamic LAN and Tailscale `ws://` addresses. Avoid a broad arbitrary-load exception unless testing proves it unavoidable and the tradeoff is accepted.
- Android native cleartext configuration is deferred with Android platform support.

## 9. Wire protocol v1

Use UTF-8 JSON messages with a versioned envelope:

```text
{
  "v": 1,
  "id": "message-or-command-id",
  "type": "event.or.command",
  "timestamp": 1234567890,
  "payload": { ... }
}
```

The protocol document is canonical. The small app and extension packages may each define local TypeScript types and runtime guards rather than introducing a shared monorepo package in the MVP.

### Pairing payload

The QR code contains a versioned custom URI or equivalent compact JSON value with:

- protocol version
- `ws://` endpoint using the selected reachable LAN or Tailscale IP and ephemeral port
- random bearer token
- Pi session ID or display hint

It must not contain conversation content, provider credentials, API keys, filesystem paths, or model prompts.

### Authentication

1. Server accepts the socket but sends no session data.
2. Client must send `pair.request` within a short timeout.
3. Server compares the token in constant time.
4. On success, server sends `pair.accepted` and `session.snapshot`.
5. On failure, server closes the socket.

One controller is allowed by default. A new controller should not silently displace an existing one.

### Host-to-app messages

Proposed minimum:

- `pair.accepted`
- `session.snapshot`
- `session.state`
- `message.started`
- `message.delta`
- `message.completed`
- `tool.started`
- `tool.completed`
- `dialog.opened`
- `dialog.resolved`
- `command.ack`
- `protocol.error`
- `pong`

### App-to-host messages

Proposed minimum:

- `pair.request`
- `comment.send` with `auto | steer | followUp`
- `run.abort`
- `dialog.respond`
- `ping`

Every state-changing app command receives an acknowledgement with the same ID. Unknown versions/types and invalid payloads are rejected without crashing Pi.

### Reconnection

- Use ping/pong and a heartbeat timeout.
- Retry with bounded exponential backoff while the app is foregrounded.
- Re-authenticate using the in-memory pairing token.
- On reconnect, request/receive a fresh ordered snapshot of recent message and allowlisted tool-card items instead of attempting complex event replay.
- The snapshot includes any still-pending generic dialogs so the app can resume them.
- Dialogs already resolved in the terminal or app are omitted and must not reappear.
- Stop retries after an explicit unpair, invalid token, or host shutdown.

## 10. Data minimization and tool projection

The extension owns the wire projection. Raw Pi event objects must never be serialized directly.

### Conversation projection

Transmit:

- user text
- assistant text and text deltas
- timestamps/IDs needed for reconciliation
- simple errors and completion status

Do not transmit:

- thinking blocks
- image base64 data
- provider request/response payloads
- system prompts or context files
- usage/cost details in the first version

### Tool projection

The active-branch snapshot interleaves recent visible message items with allowlisted historical tool-card items. Historical cards are rebuilt from stored assistant tool calls in source order using the same projector as live events. Matching stored tool results provide only success/failure status; result content and details remain ignored. Calls without a stored result are represented as running.

Default tool event:

```text
{
  "toolCallId": "...",
  "name": "read",
  "title": "Read file",
  "summary": "example.ts",
  "detail": "/Users/example/Documents/private/example.ts",
  "status": "running | succeeded | failed"
}
```

`detail` is optional, already present in the event, and limited to 4 KiB of normalized UTF-8 text. The app never requests additional detail. A card becomes locally expandable only when its compact summary is visually truncated and `detail` exists. Expansion replaces the summary text in place rather than adding a second block.

Built-in safe projections:

- `read`: compact path and optional line range in `summary`; normalized absolute path in `detail`; never file contents.
- `write` / `edit`: compact path and operation count in `summary`; normalized absolute path in `detail`; never new/old text or diff.
- `bash`: length-limited command preview in `summary`, bounded normalized full command in `detail`, and exit/cancel/error state; never stdout/stderr.
- `grep` / `find` / `ls`: short query/path summary and, when applicable, normalized absolute path detail; never result contents.
- unknown/custom tools: tool name and status only by default, with empty summary and no detail.

All strings have byte limits and control-character normalization. Project paths use project-relative summaries; external paths use a compact basename summary and may transmit their absolute path as detail. File contents, stdout/stderr, diffs, results, dedicated credential fields, and unknown-tool arguments are prohibited. There is no verbose result or fetch-more mode in the MVP; expansion reveals only the bounded `detail` already on the wire.

## 11. Security and privacy model

The MVP is for a trusted local network or a user-managed Tailscale network.

Controls:

- cryptographically random, high-entropy pairing token
- authentication before snapshot/events
- session-scoped server and token
- one active controller
- bind only when explicitly started
- clear indication in Pi while sharing is active
- explicit stop/unpair command
- message size limits, schema validation, and rate limits
- no arbitrary command endpoint
- minimized/redacted event projection with 4 KiB tool-detail limits
- no dedicated credential, raw result, or thinking transmission

Known privacy costs and limitations:

- Absolute path details can reveal usernames and directory layouts.
- Full command details can contain inline credentials. The generic projector cannot reliably detect every shell secret, so users must treat projected commands as sensitive even though dedicated credential fields remain prohibited.
- On a raw LAN, `ws://` provides no transport confidentiality. Anyone able to observe local traffic may read the projected conversation, token, paths, and commands. A challenge-response exchange cannot solve this because subsequent traffic remains plaintext.
- When the selected endpoint is reached through Tailscale, the `ws://` traffic is carried inside Tailscale's encrypted tunnel. Direct public exposure remains unsupported.

## 12. Error behavior

- Invalid QR: remain on pair screen with a useful error.
- Host unreachable: retry, then offer scan/manual entry again.
- Authentication failure: do not retry forever; require a new pair.
- Protocol mismatch: show supported/received versions.
- Phone disconnect: Pi continues normally; terminal control is never blocked.
- Phone disconnect during a permission dialog: the terminal prompt remains usable and disconnect never decides the permission. If still pending, the dialog is included when the same paired app reconnects; if already resolved, it is not replayed.
- Extension shutdown: close sockets with a specific reason when possible.
- Slow client: cap outbound queue and disconnect rather than consuming unbounded memory.

## 13. Suggested source layout

```text
app/
  app/
    _layout.tsx
    index.tsx                 # pair screen
    session.tsx               # controller screen
  src/
    connection/
    protocol/
    state/
    components/
    features/pairing/
    features/session/

extension/
  package.json
  src/
    index.ts                  # Pi registration only
    server.ts
    pairing.ts
    protocol.ts
    project-session.ts
    tool-projector.ts
    permission-dialog-bridge.ts
```

Keep modules small, but do not introduce a root monorepo/shared package until protocol drift becomes a real problem.

## 14. Testing strategy

### Extension

- pairing token validation and authentication timeout
- protocol parsing and payload limits
- event and active-branch snapshot projection/redaction for every built-in tool, including historical source ordering, absolute external paths, bounded full commands, and 4 KiB detail truncation
- historical status uses stored result metadata only; raw outputs/results remain absent and unknown custom tools expose no arguments or detail
- comment delivery selection (idle/steer/follow-up)
- permission dialog bridge preserves the existing decision/cache/logging behavior
- terminal/phone first-response-wins behavior
- multiple dialogs preserve Pi's FIFO ordering
- disconnect never resolves a permission request
- shutdown closes all resources and pending remote dialog handles

### App

- QR parser and permission states
- reducer handling ordered historical message/tool snapshot items plus streaming deltas
- tool cards render compactly by default, become pressable only when the summary visually truncates and transmitted detail exists, replace the summary in place without visible show/hide text, retain accessible expanded state/labels, and never expose output/result content
- command acknowledgements/errors
- reconnect and foreground/background transitions
- reconnect restores only dialogs that are still pending
- permission dialog select/input response behavior
- resolved dialogs cannot be answered twice

### Integration/device

- Node WebSocket client against extension for deterministic integration tests
- physical iOS device over LAN
- physical iOS device over Tailscale
- multiple network interfaces, including a Tailscale interface
- Wi-Fi disconnect/reconnect
- app background/foreground
- iOS local-network permission and ATS behavior

## 15. Delivery slices

1. **Protocol spike:** extension command, QR, app scanner, authenticated socket, hello/snapshot.
2. **Read-only controller:** initial conversation plus assistant streaming and run state.
3. **Tool projection:** compact start/end cards and redaction tests.
4. **Interaction:** comments, steering/follow-up, and abort.
5. **Permission dialogs:** add the inter-extension broker to the existing permission system, then mirror select/input requests with terminal fallback.
6. **Hardening:** heartbeats, reconnect, limits, native LAN configuration, device tests.

Each slice should remain runnable and demonstrable.

## 16. Confirmed decisions

1. The supported connection is direct over a reachable trusted LAN or user-managed Tailscale network.
2. Cleartext `ws://` is acceptable for the MVP with an explicit warning; Tailscale provides tunnel encryption when used.
3. Only one phone connects at a time.
4. A busy-session comment defaults to `steer`; follow-up remains an explicit secondary action.
5. Pairing survives backgrounding and temporary disconnects, but not a full app or Pi restart.
6. Bash cards show a compact command preview. If that preview is visually truncated, tapping the card may replace it in place with the bounded full command already transmitted; stdout/stderr and result content are never shown.
7. Terminal and phone can both answer companion dialogs; the first valid response wins.
8. iOS is the only required MVP platform. Keep ordinary Expo/React Native code portable so Android can be added later without redesign.
9. The product and Pi command are named Pi Companion and `/companion`.
10. Companion integrates with the existing permission system through a typed inter-extension dialog broker; it does not implement another permission gate.
11. Mobile interactions preserve Pi behavior and ordering; UI enhancements may improve presentation but not change semantics.
12. Tool cards are compact by default. Only visually truncated summaries with already-transmitted detail expand, replacing the summary in place without a visible show/hide control. There is no fetch-more mode, and expansion never reveals raw output or results.
13. This unreleased MVP revises protocol v1 in lockstep across host and app to add optional bounded tool `detail` and ordered historical tool cards in snapshots; a protocol v2 is not required.
14. Pairing or reconnecting restores recent active-branch tool cards in assistant source order. Stored tool results supply status only and never result content.

## 17. Remaining open decisions

1. What is the narrowest iOS ATS configuration that works for dynamic LAN and Tailscale endpoints? This requires a device spike rather than a paper decision.

## 18. Documentation reviewed

- Expo SDK 54 reference, Camera, SecureStore, BuildProperties, and app config documentation.
- React Native 0.81 networking/WebSocket documentation.
- Pi 0.83 README, extension API, TUI API, session format, RPC mode, event bus, and relevant extension examples.
- Existing `~/.pi/agent/extensions/permission-system/` implementation and prompt flow.
