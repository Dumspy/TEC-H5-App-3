# ADR 0003: Send a minimized projection, never raw Pi events

Status: Accepted

## Context

Pi events and tool results may contain file contents, shell output, diffs, system context, images, reasoning, credentials, or very large payloads. The phone only needs enough information to follow the work.

## Decision

The extension converts Pi events into a versioned, allowlisted mobile protocol. Raw event objects are never serialized. Assistant text is streamed, reasoning is omitted, and tool calls become compact metadata/status cards.

Unknown custom tools expose only their name and status unless a future explicit projector is registered. Bash is the one intentional visibility exception: show a length-limited command preview and completion state, but never stdout or stderr.

Mobile tool cards remain compact and non-expandable. There is no endpoint or UI action for fetching verbose or raw tool results.

## Consequences

### Positive

- Smaller and more stable protocol.
- Reduced privacy exposure and mobile rendering cost.
- Tool implementation details can change without breaking the app.
- Large output cannot flood the phone by default.

### Negative

- The extension must maintain projectors and redaction tests.
- Some useful debugging detail is intentionally unavailable.
- Tool interaction intentionally differs from Pi's expandable terminal cards.
- New tool types look generic until deliberately supported.
