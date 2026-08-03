# Pi Companion

Read `docs/design.md` and `docs/adr/` before changing architecture or protocol.

- `app/`: Expo SDK 54; obey `app/AGENTS.md` and use exact v54 documentation.
- `extension/`: in-process Pi extension; start sockets only from `/companion` and clean up on session shutdown.
- The existing permission system remains authoritative; bridge its dialogs through `pi.events` per ADR 0005—do not duplicate permission logic.
- Send only the allowlisted mobile projection: no thinking or full tool output; bash may show its limited command preview only; tool cards stay compact and non-expandable.
- Match Pi behavior and ordering; improve mobile presentation without changing semantics.
- MVP: one iOS controller over trusted LAN/Tailscale; keep ordinary React Native code portable.
