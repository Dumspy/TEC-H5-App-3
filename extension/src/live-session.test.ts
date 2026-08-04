import assert from "node:assert/strict";
import test from "node:test";

import type {
  MessageEndEvent,
  MessageStartEvent,
  MessageUpdateEvent,
} from "@earendil-works/pi-coding-agent";

import {
  LiveSessionProjector,
  MAX_LIVE_MESSAGE_TEXT_BYTES,
  type LiveSessionEvent,
} from "./live-session.js";

function assistant(content: unknown[], stopReason = "pending") {
  return {
    role: "assistant",
    content,
    api: "anthropic-messages",
    provider: "test",
    model: "test-model",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    timestamp: 20,
  };
}

test("projects user and streaming assistant text in lifecycle order", () => {
  const events: LiveSessionEvent[] = [];
  let nextId = 0;
  const projector = new LiveSessionProjector(
    (event) => events.push(event),
    () => `live-${++nextId}`,
  );

  projector.onMessageStart({
    type: "message_start",
    message: {
      role: "user",
      content: [
        { type: "image", data: "private-image" },
        { type: "text", text: "Please review this" },
      ],
      timestamp: 10,
    },
  } as MessageStartEvent);
  projector.onMessageEnd({
    type: "message_end",
    message: {
      role: "user",
      content: [{ type: "text", text: "Please review this" }],
      timestamp: 10,
    },
  } as MessageEndEvent);

  projector.onMessageStart({
    type: "message_start",
    message: assistant([
      { type: "thinking", thinking: "private reasoning" },
      { type: "toolCall", id: "call-1", name: "read", arguments: { path: "/secret" } },
    ]),
  } as MessageStartEvent);
  projector.onMessageUpdate({
    type: "message_update",
    message: assistant([{ type: "text", text: "Visible" }]),
    assistantMessageEvent: {
      type: "text_delta",
      contentIndex: 0,
      delta: "Visible",
      partial: assistant([{ type: "text", text: "Visible" }]),
    },
  } as MessageUpdateEvent);
  projector.onMessageEnd({
    type: "message_end",
    message: assistant(
      [
        { type: "thinking", thinking: "private reasoning" },
        { type: "text", text: "Visible" },
      ],
      "stop",
    ),
  } as MessageEndEvent);

  assert.deepEqual(
    events.map((event) => event.type),
    [
      "message.started",
      "message.completed",
      "message.started",
      "message.delta",
      "message.completed",
    ],
  );
  assert.equal(JSON.stringify(events).includes("private reasoning"), false);
  assert.equal(JSON.stringify(events).includes("private-image"), false);
  assert.equal(JSON.stringify(events).includes("/secret"), false);
  assert.deepEqual(events.at(-1), {
    type: "message.completed",
    payload: { messageId: "live-2", text: "Visible", status: "completed" },
  });
});

test("marks failed assistant completion and caps streamed text by UTF-8 bytes", () => {
  const events: LiveSessionEvent[] = [];
  const projector = new LiveSessionProjector((event) => events.push(event), () => "assistant-1");
  const oversized = "é".repeat(MAX_LIVE_MESSAGE_TEXT_BYTES);

  projector.onMessageStart({
    type: "message_start",
    message: assistant([]),
  } as MessageStartEvent);
  projector.onMessageUpdate({
    type: "message_update",
    message: assistant([]),
    assistantMessageEvent: {
      type: "text_delta",
      contentIndex: 0,
      delta: oversized,
      partial: assistant([{ type: "text", text: oversized }]),
    },
  } as MessageUpdateEvent);
  projector.onMessageEnd({
    type: "message_end",
    message: assistant([{ type: "text", text: oversized }], "error"),
  } as MessageEndEvent);

  const delta = events.find((event) => event.type === "message.delta");
  assert.ok(delta && delta.type === "message.delta");
  assert.equal(Buffer.byteLength(delta.payload.delta, "utf8"), MAX_LIVE_MESSAGE_TEXT_BYTES);
  assert.deepEqual(events.at(-1), {
    type: "message.completed",
    payload: {
      messageId: "assistant-1",
      text: "é".repeat(MAX_LIVE_MESSAGE_TEXT_BYTES / 2),
      status: "failed",
    },
  });
});
