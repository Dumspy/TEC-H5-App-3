import assert from "node:assert/strict";
import test from "node:test";

import WebSocket from "ws";

import { generatePairingToken } from "./pairing.js";
import { CLOSE_CODES, createEnvelope } from "./protocol.js";
import { CompanionServer } from "./server.js";

const snapshot = {
  session: { id: "session-1", host: "test-host" },
  runState: "idle" as const,
  items: [],
  dialogs: [],
  truncated: false,
};

test("sends no session data until authentication, then sends acknowledgement and snapshot", async (t) => {
  const token = generatePairingToken();
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onCommand: (command) => ({ commandType: command.type, status: "accepted" }),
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
    onCommand: (command) => ({ commandType: command.type, status: "accepted" }),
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

test("acknowledges authenticated commands with their id and handles duplicates once", async (t) => {
  const token = generatePairingToken();
  const handled: string[] = [];
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onCommand: (command) => {
      handled.push(command.id);
      return { commandType: command.type, status: "accepted", message: "Applied." };
    },
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => undefined,
  });
  t.after(() => server.stop("Test complete."));

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => socket.terminate());
  await onceOpen(socket);
  const messages: Array<{ id: string; type: string; payload: Record<string, unknown> }> = [];
  socket.on("message", (data) => messages.push(JSON.parse(data.toString("utf8"))));

  socket.send(JSON.stringify(createEnvelope("pair.request", { token })));
  await waitFor(() => messages.length === 2);

  const command = createEnvelope(
    "comment.send",
    { text: "Please focus on tests", mode: "auto" as const },
    "command-1",
  );
  socket.send(JSON.stringify(command));
  await waitFor(() => messages.length === 3);

  assert.equal(messages[2].type, "command.ack");
  assert.equal(messages[2].id, "command-1");
  assert.deepEqual(messages[2].payload, {
    commandType: "comment.send",
    status: "accepted",
    message: "Applied.",
  });

  socket.send(JSON.stringify(command));
  await waitFor(() => messages.length === 4);
  assert.equal(messages[3].id, "command-1");
  assert.equal(messages[3].payload.status, "rejected");
  assert.deepEqual(handled, ["command-1"]);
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

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for WebSocket messages.");
    await delay(5);
  }
}
