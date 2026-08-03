# ADR 0004: Keep the Expo client architecture small

Status: Accepted

## Context

The initialized Expo app contains a generic tabs starter, but the MVP has only pairing and one controller view. It needs a WebSocket lifecycle and streaming state, not a large application framework.

## Decision

Use Expo Router with a two-screen stack, one connection provider/service, and React Context plus `useReducer`. Use React Native's built-in `WebSocket` and `expo-camera` for QR scanning. Do not add Redux, Zustand, a query library, or a WebSocket client library.

Pairing credentials remain in memory. Backgrounding and temporary disconnects may reconnect, but a full app or Pi restart requires rescanning; `expo-secure-store` is not required.

Only iOS is required for the MVP. Keep normal Expo/React Native application code portable, while deferring Android-specific cleartext configuration and device validation.

## Consequences

### Positive

- Few dependencies and a small conceptual surface.
- Connection behavior is centralized and testable.
- Screens remain mostly presentational.
- The app can be exercised in Expo Go during early development.

### Negative

- A full app restart requires rescanning in the initial design.
- Context/reducer code must carefully buffer streaming deltas.
- An iOS development build and physical device are still required to validate final LAN/Tailscale and ATS configuration.
- Android remains unverified until its later platform-specific work is completed.
