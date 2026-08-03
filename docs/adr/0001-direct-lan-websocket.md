# ADR 0001: Direct LAN or Tailscale WebSocket transport

Status: Accepted

## Context

The mobile app needs a live, bidirectional connection to a Pi process running on the user's computer. The project should remain small and should not require accounts or hosted infrastructure.

## Decision

For the MVP, the Pi extension hosts a session-scoped WebSocket server and the phone connects directly through either a reachable trusted LAN or the user's Tailscale network. Pairing transfers the selected LAN/Tailscale endpoint and a random bearer token by QR code.

## Consequences

### Positive

- No cloud service, account system, database, or deployment.
- Low latency and straightforward bidirectional streaming.
- React Native and Node both have mature WebSocket support.
- The computer remains the authority for the Pi session.

### Negative

- Without Tailscale, the computer and phone need to be on the same reachable LAN.
- Guest Wi-Fi, client isolation, firewalls, and incorrect interface selection can prevent connection.
- `ws://` is plaintext on a raw LAN and requires native cleartext/LAN configuration.
- Tailscale must already be installed, authenticated, and connected on both devices when used.
- Direct public-internet exposure and arbitrary untrusted-network use are not supported.

## Deferred alternatives

- Hosted relay with authenticated `wss://` connections.
- Local TLS with certificate provisioning/pinning.
- Polling or HTTP/SSE split transport.
