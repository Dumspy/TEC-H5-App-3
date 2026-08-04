# ADR 0003: Send a minimized projection, never raw Pi events

Status: Accepted

## Context

Pi events and tool results may contain file contents, shell output, diffs, system context, images, reasoning, credentials, or very large payloads. The phone only needs enough information to follow the work.

## Decision

The extension converts Pi events and active-branch session entries into a versioned, allowlisted mobile protocol. Raw event and session-entry objects are never serialized. Assistant text is streamed, reasoning is omitted, and live or historical tool calls become compact-by-default metadata/status cards. Historical cards retain assistant source order; matching stored tool results contribute only success/failure status, never result content or details.

A known tool may include one bounded `detail` string in the original start/completion event. File-oriented tools may transmit a normalized full absolute path, including paths outside the project. Bash may transmit a bounded normalized full command while retaining a shorter command preview as its summary. A card becomes locally expandable only when its compact summary is visually truncated and bounded detail exists. Tapping the card replaces the clipped summary in the same text area with the already-transmitted detail; there is no separate detail block, visible show/hide control, or fetch-more endpoint.

File contents, stdout/stderr, diffs, tool results, dedicated credential fields, and unknown-tool arguments remain prohibited. Unknown custom tools expose only their normalized name and status unless a future explicit projector is registered. Expansion never reveals raw tool output.

## Consequences

### Positive

- Smaller and more stable protocol than raw event forwarding.
- Compact cards retain a low mobile rendering cost while bounded detail provides useful context.
- Late pairing and reconnection restore recent historical tool cards without event replay.
- Expansion needs no additional request, host state, or fetch-more endpoint.
- Tool implementation details can change without breaking the app.
- Large output cannot flood the phone through tool-result projection.

### Negative

- The extension must maintain projectors, strict size limits, and redaction tests.
- Some useful debugging detail is intentionally unavailable.
- Absolute paths can reveal usernames and directory layouts.
- Commands can contain inline credentials that cannot be reliably identified by generic command projection.
- Raw LAN `ws://` traffic remains plaintext, so observers may read transmitted paths, commands, conversation text, and the pairing token.
- New tool types look generic until deliberately supported.
