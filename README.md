# Pi Companion

Pi Companion is a mobile controller for one active [Pi](https://github.com/earendil-works/pi-mono) terminal session. The Pi extension exposes an explicitly started WebSocket server over a trusted LAN or Tailscale connection, and the Expo app pairs with it by scanning a terminal QR code.

Target versions:

- Pi 0.83
- Expo SDK 54
- React Native 0.81
- iOS MVP

## Current status

Delivery slices 1 and 2—the pairing spike and read-only live controller—are implemented.

### Pi extension

The extension in `extension/` provides:

- `/companion` to select a reachable private LAN or Tailscale IPv4 interface and start pairing;
- `/companion stop` to stop sharing;
- a WebSocket server that starts only after `/companion` is invoked;
- a random, session-scoped 32-byte bearer token;
- a terminal QR code and equivalent manual pairing URI;
- authentication timeout, constant-time token comparison, payload limits, and one-controller enforcement;
- an initial allowlisted active-session snapshot after authentication;
- live user/assistant message lifecycle projection using `message.started`, `message.delta`, and `message.completed`;
- live `idle` / `running` state projection using Pi agent lifecycle events;
- a 64 KiB visible-text cap for each projected live message;
- socket, timer, and pending authentication cleanup on stop or Pi session shutdown.

Snapshots and live events include visible user and assistant text only. They do not expose thinking, images, tool arguments, tool output, filesystem paths, prompts, usage details, or provider payloads.

### Expo app

The app in `app/` provides:

- a two-screen Expo Router stack for pairing and session state;
- QR scanning with the Expo SDK 54 version of `expo-camera`;
- camera permission handling and manual pairing entry;
- strict validation of protocol version, bearer token, session ID, and private LAN/Tailscale `ws://` endpoint;
- one centralized WebSocket connection provider;
- connecting, authenticating, connected, and disconnected states;
- a reducer-backed chronological conversation initialized from the session snapshot;
- buffered assistant text streaming with final-message reconciliation;
- native Markdown presentation for assistant headings, emphasis, lists, quotes, code, tables, and safe web links;
- remote Markdown images disabled to preserve the MVP's no-image projection;
- live connection and Pi run-state indicators;
- follow-newest scrolling that pauses when the user scrolls upward;
- camera usage and iOS local-network descriptions without a broad ATS exception.

### Protocol

The canonical wire contract through delivery slice 2 is documented in [`docs/protocol-v1.md`](docs/protocol-v1.md). The higher-level accepted design and architecture decisions are in [`docs/design.md`](docs/design.md) and [`docs/adr/`](docs/adr/).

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

Raw LAN connections use plaintext `ws://`. Prefer Tailscale on networks that are not fully trusted. Direct public-internet exposure is unsupported.

## Validation

The current slice passes:

```sh
cd app
pnpm typecheck
pnpm lint
pnpm test
npx expo-doctor
```

- App typecheck and lint
- 8 app pairing, protocol, Markdown-policy, and streaming-reducer tests
- Expo Doctor: 18/18 checks
- iOS Expo bundle export

```sh
cd extension
pnpm typecheck
pnpm test
```

- Extension typecheck
- 12 extension protocol, pairing, live projection, and authenticated-server tests

## Remaining device spike

A physical iOS device still needs to validate:

- direct LAN connectivity;
- Tailscale connectivity;
- iOS local-network permission behavior;
- the narrowest ATS configuration needed for dynamic plaintext LAN/Tailscale WebSocket endpoints.

A broad arbitrary-load ATS exception has intentionally not been added.
