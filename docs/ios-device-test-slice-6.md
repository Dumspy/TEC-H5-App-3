# Slice 6 iOS device validation

Status: Deferred; awaiting physical iPhone results

This checklist validates Pi Companion's direct `ws://` transport on a development build. Expo Go is not sufficient for the final native check because it does not use Pi Companion's generated `Info.plist`.

## Baseline decision

Test the current app first, with **no `NSAppTransportSecurity` exceptions**.

The current Expo SDK 54 config already provides:

- the `expo-camera` config plugin with a camera usage description;
- QR-only `CameraView` scanning;
- `NSLocalNetworkUsageDescription`;
- no Bonjour service declaration, because Companion connects to a scanned IP address and does not browse or advertise services;
- no `NSAllowsArbitraryLoads` or other ATS exception.

React Native 0.81 implements the global iOS `WebSocket` through `RCTWebSocketModule` and SocketRocket 0.7.1. SocketRocket opens the `ws://` connection with `CFStreamCreatePairWithSocketToHost`, rather than an HTTP request through `URLSession`. This makes the no-exception baseline the narrowest and most likely correct configuration, but a physical device must confirm the behavior.

## Prerequisites

- A physical iPhone with Developer Mode enabled.
- The Mac and iPhone on the same trusted LAN for the LAN cases.
- Tailscale installed, authenticated, and connected on both devices for the Tailscale cases.
- A unique `expo.ios.bundleIdentifier` configured locally if Expo requests one.
- Pi running with the Companion extension.

Build and install locally from `app/`:

```sh
pnpm exec expo run:ios --device
```

After native configuration has been built once, JavaScript-only iterations can use:

```sh
pnpm start
```

Changing `app.json` requires regenerating/rebuilding the native app before retesting.

## Record the environment

- iPhone model:
- iOS version:
- Mac model/macOS version:
- Xcode version:
- LAN address/interface selected:
- Tailscale addresses selected:
- Development-build commit:

## Test matrix

Record `Pass`, `Fail`, or `Not tested`, plus any close code or iOS console error.

| Case | Expected result | Result / notes |
| --- | --- | --- |
| Camera permission granted | QR scanner opens and reads only QR codes | |
| Camera permission denied | Pair screen explains the denial and offers Settings when it cannot ask again | |
| Local-network permission granted | LAN pairing authenticates and receives a fresh snapshot | |
| Local-network permission denied | Connection fails without exposing data before authentication; pairing remains recoverable after enabling permission in Settings | |
| Direct private-LAN `ws://` | Pairing, transcript, tools, comments, abort, and dialogs work without an ATS exception | |
| Tailscale `ws://` | Same behavior through the selected `100.64.0.0/10` endpoint | |
| Multiple host interfaces | `/companion` lists suitable LAN/Tailscale choices and the selected QR endpoint is reachable | |
| Wi-Fi disabled during a run | App shows reconnecting/disconnected state; Pi and terminal permissions continue normally | |
| Wi-Fi restored | App reauthenticates from memory and replaces state with a fresh ordered snapshot | |
| App background then foreground | Socket is released in the background and reconnects on return without rescanning | |
| Pending dialog during disconnect | Disconnect does not decide it; unresolved dialog returns in the snapshot, terminal-resolved dialog does not | |
| `/companion stop` | App stops retrying after host close and Pi clears sharing status/resources | |
| Pi/session shutdown | Socket closes, token expires, and rescanning is required | |
| Heartbeat loss | Stale connection closes and follows bounded foreground retry behavior | |

## ATS diagnosis

Watch the Xcode device console while testing. An ATS rejection normally includes `NSURLErrorDomain` code `-1022` or text stating that a cleartext resource load was blocked by App Transport Security.

Use this decision order:

1. **Both LAN and Tailscale pass with current config:** retain no ATS dictionary. This is the intended result.
2. **A connection fails without an ATS error:** investigate local-network permission, routing, firewall, interface selection, client isolation, or Tailscale state. Do not add ATS keys.
3. **A physical-device log proves an ATS rejection:** record the complete non-sensitive error and which endpoint class failed before changing configuration. Test the narrow `NSAllowsLocalNetworking` key first if the failure is limited to local networking.
4. **Do not add `NSAllowsArbitraryLoads` by default.** Dynamic IP endpoints cannot be safely enumerated as exception domains. A broad exception requires evidence that no narrower setting works and explicit acceptance of the App Store/security trade-off.

Do not copy pairing tokens, conversation text, paths, commands, or permission-dialog contents into the test record.

## Final result

- LAN result:
- Tailscale result:
- Local-network permission result:
- ATS console evidence:
- Narrowest working ATS configuration:
- Follow-up changes required:
