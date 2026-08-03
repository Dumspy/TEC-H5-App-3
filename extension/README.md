# Pi Companion extension

Install dependencies once, then launch interactive Pi with this extension:

```sh
pnpm install
pnpm start
```

The `start` package script runs:

```sh
pi -e ./src/index.ts
```

Inside Pi, run `/companion` to start pairing and `/companion stop` to stop sharing. The WebSocket server is not started by `pnpm start`; it starts only after `/companion` is invoked.

Development checks:

```sh
pnpm typecheck
pnpm test
```
