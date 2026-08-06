# Pi Companion app

Expo SDK 54 client for pairing with and controlling one active Pi Companion session.

## Run

```sh
pnpm install
pnpm start
```

The app supports QR scanning on a device and manual pairing entry for simulator/debug use.

## Checks

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm dlx expo-doctor
```

The iOS LAN/ATS spike and physical-device matrix are intentionally deferred. See [`../docs/ios-device-test-slice-6.md`](../docs/ios-device-test-slice-6.md) when that work resumes.
