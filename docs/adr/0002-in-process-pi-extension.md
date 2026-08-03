# ADR 0002: Use an in-process Pi extension, not RPC mode

Status: Accepted

## Context

Pi exposes rich extension lifecycle events and also offers a complete RPC mode. The user should keep using the normal interactive terminal while the phone acts as a companion.

## Decision

Implement the bridge as an in-process Pi extension loaded into interactive Pi. It observes lifecycle events, projects safe mobile events, and invokes explicit Pi extension APIs for comments and aborts.

## Consequences

### Positive

- The existing Pi TUI remains the primary interface.
- `/companion` can start pairing inside the current session.
- No child Pi process or stdin/stdout supervisor is required.
- Extension hooks provide the needed streaming and tool lifecycle data.

### Negative

- The extension must define its own small remote command protocol.
- Pi built-in TUI commands cannot simply be invoked remotely.
- The existing permission extension must cooperate through Pi's inter-extension event bus at its dialog creation points.
- UI calls already created internally by unrelated extensions cannot be transparently captured because Pi exposes no generic dialog-created hook or UI middleware.

## Rejected alternative

Running Pi in RPC mode offers a broad event and extension-UI protocol, but would make a bridge process responsible for supervising Pi and would move away from the requirement that the existing interactive Pi session remain primary.
