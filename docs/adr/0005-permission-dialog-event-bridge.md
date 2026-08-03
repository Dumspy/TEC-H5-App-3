# ADR 0005: Bridge the existing permission system through `pi.events`

Status: Accepted

## Context

The user already has a permission-system extension that intercepts untrusted tool calls, resolves policy, caches session approvals, logs decisions, and creates terminal prompts with `ctx.ui.select()` and `ctx.ui.input()`.

Pi does not emit a generic event when those UI methods create a dialog. Companion therefore cannot reliably capture an already-created prompt from the outside.

## Decision

Keep the permission system as the sole policy and decision authority. Refactor only its prompt creation points to use a small typed dialog broker:

1. Create a uniquely identified generic `select`, `confirm`, `input`, or `editor` request containing the producer's exact labels, values, title/message, prefill, and placeholder.
2. Emit `companion:dialog:request` on Pi's shared `pi.events` bus.
3. Open the existing terminal prompt with an abort signal.
4. Race the terminal response against an optional remote response.
5. Accept the first valid response exactly once.
6. Dismiss the other surface and emit `companion:dialog:resolved`.
7. Return the chosen value to the unchanged permission decision flow.

The Companion extension listens to the bus, projects requests onto its WebSocket protocol, and relays app responses to the local one-shot responder. The app mirrors producer-supplied dialogs one-to-one and Companion does not rename options, infer their semantics, or transform response values. It does not evaluate rules, grant permissions itself, mutate the permission cache, or write permission logs.

The event payload may contain an in-process callback or responder object because it stays inside Pi. Only a sanitized serializable projection is sent over WebSocket.

## Failure behavior

- With no Companion extension or paired phone, the terminal prompt continues normally.
- Phone disconnection never resolves, approves, or denies a pending request.
- A reconnect snapshot includes requests that are still pending; resolved requests are never replayed.
- Invalid, stale, duplicated, or mismatched responses are ignored/rejected.
- Session shutdown cancels pending remote handles without changing permission outcomes.
- Terminal and phone may both display the request; first valid response wins.
- Multiple pending requests retain Pi's creation order and the app exposes only the next answerable request.

## Initial producer: permission system

The bridge must cover the permission system's existing:

- `Yes` / `No` / `Explain` tool approval selection;
- external-directory `Yes` / `No` confirmation;
- “What should I do instead?” text input after denial.

The permission system retains all current explanation steering, alternative-action steering, session approval caching, hard-stop behavior, and audit logging.

## Consequences

### Positive

- No duplicate permission policy or competing `tool_call` handler.
- Existing terminal behavior remains the reliable fallback.
- Companion remains a transport/UI integration rather than a security authority.
- The contract can later be used by another cooperating extension without monkey-patching Pi UI.

### Negative

- The existing permission extension requires a small code change.
- Arbitrary dialogs from unrelated extensions remain unavailable unless they adopt the same broker contract.
- The request/response lifecycle needs race, cancellation, and stale-response tests.
