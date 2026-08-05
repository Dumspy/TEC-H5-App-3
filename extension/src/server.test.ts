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

test("responds to authenticated heartbeats with a correlated pong", async (t) => {
  const token = generatePairingToken();
  let commandCount = 0;
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onCommand: (command) => {
      commandCount += 1;
      return { commandType: command.type, status: "accepted" };
    },
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => undefined,
  });
  t.after(() => server.stop("Test complete."));

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => socket.terminate());
  await onceOpen(socket);
  const messages: Array<{ id: string; type: string; payload: unknown }> = [];
  socket.on("message", (data) => messages.push(JSON.parse(data.toString("utf8"))));

  socket.send(JSON.stringify(createEnvelope("pair.request", { token })));
  await waitFor(() => messages.length === 2);
  socket.send(JSON.stringify(createEnvelope("ping", {}, "heartbeat-1")));
  await waitFor(() => messages.length === 3);

  assert.equal(messages[2].id, "heartbeat-1");
  assert.equal(messages[2].type, "pong");
  assert.deepEqual(messages[2].payload, {});
  assert.equal(commandCount, 0);
});

test("disconnects an authenticated controller that stops sending heartbeats", async (t) => {
  const token = generatePairingToken();
  let disconnected = 0;
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onCommand: (command) => ({ commandType: command.type, status: "accepted" }),
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => {
      disconnected += 1;
    },
    heartbeatTimeoutMs: 40,
  });
  t.after(() => server.stop("Test complete."));

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => socket.terminate());
  await onceOpen(socket);
  const closed = onceClose(socket);
  socket.send(JSON.stringify(createEnvelope("pair.request", { token })));

  assert.equal(await closed, CLOSE_CODES.heartbeatTimeout);
  await waitFor(() => disconnected === 1);
});

test("reauthenticates a reconnect and sends a fresh pending-dialog snapshot", async (t) => {
  const token = generatePairingToken();
  let snapshotCount = 0;
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => ({
      ...snapshot,
      dialogs:
        snapshotCount++ === 0
          ? [{ dialogId: "dialog-1", kind: "input" as const, title: "Pending" }]
          : [],
    }),
    onCommand: (command) => ({ commandType: command.type, status: "accepted" }),
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => undefined,
  });
  t.after(() => server.stop("Test complete."));

  const first = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => first.terminate());
  await onceOpen(first);
  const firstMessages: Array<{ type: string; payload: typeof snapshot }> = [];
  first.on("message", (data) => firstMessages.push(JSON.parse(data.toString("utf8"))));
  first.send(JSON.stringify(createEnvelope("pair.request", { token })));
  await waitFor(() => firstMessages.length === 2);
  assert.equal(firstMessages[1].payload.dialogs.length, 1);

  const firstClosed = onceClose(first);
  first.close(1000, "Temporary disconnect.");
  await firstClosed;

  const second = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => second.terminate());
  await onceOpen(second);
  const secondMessages: Array<{ type: string; payload: typeof snapshot }> = [];
  second.on("message", (data) => secondMessages.push(JSON.parse(data.toString("utf8"))));
  second.send(JSON.stringify(createEnvelope("pair.request", { token })));
  await waitFor(() => secondMessages.length === 2);

  assert.equal(secondMessages[1].type, "session.snapshot");
  assert.deepEqual(secondMessages[1].payload.dialogs, []);
  assert.equal(snapshotCount, 2);
});

test("disconnects an authenticated controller that exceeds the message rate", async (t) => {
  const token = generatePairingToken();
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onCommand: (command) => ({ commandType: command.type, status: "accepted" }),
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => undefined,
    maxClientMessagesPerWindow: 2,
    clientRateWindowMs: 10_000,
  });
  t.after(() => server.stop("Test complete."));

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => socket.terminate());
  await onceOpen(socket);
  const messages: Array<{ type: string }> = [];
  socket.on("message", (data) => messages.push(JSON.parse(data.toString("utf8"))));
  socket.send(JSON.stringify(createEnvelope("pair.request", { token })));
  await waitFor(() => messages.length === 2);

  const closed = onceClose(socket);
  socket.send(JSON.stringify(createEnvelope("ping", {}, "ping-1")));
  socket.send(JSON.stringify(createEnvelope("ping", {}, "ping-2")));
  socket.send(JSON.stringify(createEnvelope("ping", {}, "ping-3")));

  assert.equal(await closed, CLOSE_CODES.rateLimited);
  assert.equal(messages.filter((message) => message.type === "pong").length, 2);
});

test("disconnects before queueing a frame beyond the outbound buffer limit", async (t) => {
  const token = generatePairingToken();
  let connected = 0;
  let disconnected = 0;
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onCommand: (command) => ({ commandType: command.type, status: "accepted" }),
    onControllerConnected: () => {
      connected += 1;
    },
    onControllerDisconnected: () => {
      disconnected += 1;
    },
    maxOutboundBufferBytes: 1,
  });
  t.after(() => server.stop("Test complete."));

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => socket.terminate());
  await onceOpen(socket);
  const closed = onceClose(socket);
  socket.send(JSON.stringify(createEnvelope("pair.request", { token })));

  assert.equal(await closed, CLOSE_CODES.slowController);
  assert.equal(connected, 0);
  assert.equal(disconnected, 0);
});

test("caps concurrent unauthenticated sockets and frees capacity on close", async (t) => {
  const token = generatePairingToken();
  const server = await CompanionServer.start({
    host: "127.0.0.1",
    token,
    sessionId: "session-1",
    createSnapshot: () => snapshot,
    onCommand: (command) => ({ commandType: command.type, status: "accepted" }),
    onControllerConnected: () => undefined,
    onControllerDisconnected: () => undefined,
    maxPendingConnections: 1,
  });
  t.after(() => server.stop("Test complete."));

  const pending = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => pending.terminate());
  await onceOpen(pending);

  const rejected = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => rejected.terminate());
  const rejectedClose = onceClose(rejected);
  await onceOpen(rejected);
  assert.equal(await rejectedClose, CLOSE_CODES.rateLimited);

  const pendingClose = onceClose(pending);
  pending.close(1000, "Release pending slot.");
  await pendingClose;

  const replacement = new WebSocket(`ws://127.0.0.1:${server.port}`);
  t.after(() => replacement.terminate());
  await onceOpen(replacement);
  const messages: Array<{ type: string }> = [];
  replacement.on("message", (data) => messages.push(JSON.parse(data.toString("utf8"))));
  replacement.send(JSON.stringify(createEnvelope("pair.request", { token })));
  await waitFor(() => messages.length === 2);
  assert.deepEqual(messages.map((message) => message.type), ["pair.accepted", "session.snapshot"]);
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
