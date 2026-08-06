# Pi Companion

Pi Companion is a mobile controller for one active [Pi](https://github.com/earendil-works/pi-mono) terminal session. The Pi extension exposes an explicitly started WebSocket server over a trusted LAN or Tailscale connection, and the Expo app pairs with it by scanning a terminal QR code.

Target versions:

- Pi 0.83
- Expo SDK 54
- React Native 0.81
- iOS MVP

## Current status

Delivery slices 1 through 6 are implemented in software: pairing, the read-only controller, compact tool projection, interaction commands, permission dialogs, and connection hardening. The iOS LAN/ATS spike and physical-device matrix remain intentionally deferred.

### Pi extension

The extension in `extension/` provides:

- `/companion` to select a reachable private LAN or Tailscale IPv4 interface and start pairing;
- `/companion stop` to stop sharing;
- a WebSocket server that starts only after `/companion` is invoked;
- a random, session-scoped 32-byte bearer token;
- a terminal QR code and equivalent manual pairing URI;
- authentication timeout, constant-time token comparison, payload limits, and one-controller enforcement;
- an initial allowlisted active-branch snapshot with ordered recent message and historical tool-card items after authentication;
- live user/assistant message lifecycle projection using `message.started`, `message.delta`, and `message.completed`;
- historical and live compact-by-default tool projection, preserving assistant source order and correlating live completion by tool call ID even when parallel tools finish out of order;
- allowlisted summaries and optional bounded detail for `read`, `write`, `edit`, `bash`, `grep`, `find`, and `ls`, with name/status-only cards for unknown tools;
- project-relative or basename summaries, normalized absolute path detail including paths outside the project, bounded full-command detail, and no raw arguments or results;
- live `idle` / `running` state projection using Pi agent lifecycle events;
- a typed `pi.events` bridge for the existing permission system's select/input prompts, with FIFO ordering, terminal/phone first-response-wins behavior, pending-dialog snapshots, and `waiting-for-input` state;
- allowlisted comment, steering/follow-up, abort, and dialog-response commands with correlated acknowledgements;
- a 64 KiB visible-text cap for each projected live message;
- socket, timer, and pending authentication cleanup on stop or Pi session shutdown.

Snapshots interleave visible user/assistant messages with allowlisted historical tool cards; live message and tool events continue from there. Historical status is derived only from matching stored result metadata, while result content/details are ignored. Tool projections contain compact allowlisted metadata plus at most 4 KiB of normalized absolute-path or full-command detail. They never expose thinking, images, file contents, written text, diffs, stdout/stderr, tool results, raw argument objects, prompts, usage details, or provider payloads. Unknown tools receive no argument detail.

### Expo app

The app in `app/` provides:

- a two-screen Expo Router stack for pairing and session state;
- QR scanning with the Expo SDK 54 version of `expo-camera`;
- camera permission handling and manual pairing entry;
- strict validation of protocol version, bearer token, session ID, and private LAN/Tailscale `ws://` endpoint;
- one centralized WebSocket connection provider;
- connecting, authenticating, connected, and disconnected states;
- a reducer-backed chronological conversation initialized from ordered historical message/tool snapshot items;
- historical and live tool cards interleaved in Pi order, with live cards updated in place by tool call ID;
- compact-by-default tool presentation with running/succeeded/failed state and in-place expansion only when a visually truncated summary has already-transmitted path/command detail;
- whole-card tap-to-expand behavior with accessible state/labels, no visible show/hide control, and no output/result or fetch-more view;
- buffered assistant text streaming with final-message reconciliation;
- native Markdown presentation for assistant headings, emphasis, lists, quotes, code, tables, and safe web links;
- remote Markdown images disabled to preserve the MVP's no-image projection;
- live connection and Pi run-state indicators;
- one-at-a-time permission selection/input UI that preserves producer labels and values, disables the composer while active, and keeps abort available;
- comments, steering/follow-up delivery, and active-run abort controls with acknowledgement feedback;
- follow-newest scrolling that pauses when the user scrolls upward;
- camera usage and iOS local-network descriptions without a broad ATS exception.

### Protocol

The canonical wire contract through delivery slice 6 is documented in [`docs/protocol-v1.md`](docs/protocol-v1.md). The higher-level accepted design and architecture decisions are in [`docs/design.md`](docs/design.md) and [`docs/adr/`](docs/adr/).

## Run Pi Companion

### 1. Start Pi with the extension

```sh
cd extension
pnpm install
pnpm start
```

The `start` script runs:

```sh
pi -e ./src/index.ts
```

Starting Pi does **not** start the WebSocket server. In the interactive Pi session, run:

```text
/companion
```

Choose an interface if prompted, then scan the displayed QR code. To stop sharing:

```text
/companion stop
```

### 2. Start the Expo app

In another terminal:

```sh
cd app
pnpm install
pnpm start
```

Open the app on an iOS device, grant camera access, and scan the QR code shown by Pi. Expo Go can be used for the early pairing flow; final native network behavior still requires a development build and physical-device validation.

Raw LAN connections use plaintext `ws://`. Transmitted absolute paths can reveal usernames and directory layouts, and full commands can contain inline credentials. Prefer Tailscale on networks that are not fully trusted. Direct public-internet exposure is unsupported.

## Validation

The current implementation passes:

```sh
cd app
pnpm typecheck
pnpm lint
pnpm test
pnpm dlx expo-doctor
```

- App typecheck and lint
- 21 app pairing, protocol, Markdown-policy, reconnect-policy, snapshot/streaming/dialog reducer, and tool-card expansion-state tests
- Expo Doctor: 18/18 checks
- iOS Expo bundle export

```sh
cd extension
pnpm typecheck
pnpm test
```

- Extension typecheck
- 34 extension protocol, pairing, live projection, tool-redaction, permission-dialog bridge, interaction, authenticated-server, heartbeat, and resource-limit tests

## Deferred device validation

The deferred physical-iOS work will validate:

- direct LAN connectivity;
- Tailscale connectivity;
- iOS local-network permission behavior;
- the narrowest ATS configuration needed for dynamic plaintext LAN/Tailscale WebSocket endpoints.

A broad arbitrary-load ATS exception has intentionally not been added.
