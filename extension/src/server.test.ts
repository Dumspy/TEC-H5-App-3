import assert from "node:assert/strict";
import test from "node:test";

import WebSocket from "ws";

import { generatePairingToken } from "./pairing.js";
import { CLOSE_CODES, createEnvelope } from "./protocol.js";
import { CompanionServer } from "./server.js";

const snapshot = {
  session: { id: "session-1", host: "test-host" },
  runState: "idle" as const,
  messages: [],
  truncated: false,
};

test("sends no session data until authentication, then sends acknowledgement and snapshot", async (t) => {
  const token = generatePairingToken();
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => undefined,
  });
  t.after(() => server.stop("Test complete."));

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => socket.terminate());
  await onceOpen(socket);

  const messages: Array<{ type: string; payload: unknown }> = [];
  socket.on("message", (data) => messages.push(JSON.parse(data.toString("utf8"))));
  server.publish("session.state", { runState: "running" });
  await delay(25);
  assert.equal(messages.length, 0);

  const received = new Promise<void>((resolve) => {
    socket.on("message", () => {
      if (messages.length === 2) resolve();
    });
  });
  socket.send(JSON.stringify(createEnvelope("pair.request", { token })));
  await received;

  assert.deepEqual(
    messages.map((message) => message.type),
    ["pair.accepted", "session.snapshot"],
  );
  assert.deepEqual(messages[1].payload, snapshot);

  server.publish("session.state", { runState: "running" });
  await delay(25);
  assert.equal(messages[2].type, "session.state");
  assert.deepEqual(messages[2].payload, { runState: "running" });
});

test("rejects an invalid pairing token", async (t) => {
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token: generatePairingToken(),
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => undefined,
  });
  t.after(() => server.stop("Test complete."));

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => socket.terminate());
  await onceOpen(socket);
  const closed = onceClose(socket);
  socket.send(
    JSON.stringify(createEnvelope("pair.request", { token: generatePairingToken() })),
  );

  const code = await closed;
  assert.equal(code, CLOSE_CODES.authenticationFailed);
});

function onceOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
}

function onceClose(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => socket.once("close", (code) => resolve(code)));
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
