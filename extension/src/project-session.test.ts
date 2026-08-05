import assert from "node:assert/strict";
import test from "node:test";

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { createSessionSnapshot } from "./project-session.js";

test("snapshot preserves ordered messages and allowlisted historical tool cards", () => {
  const ctx = {
    cwd: "/workspace/project",
    sessionManager: {
      getSessionId: () => "session-1",
      getBranch: () => [
        {
          type: "message",
          id: "user-1",
          message: {
            role: "user",
            content: [
              { type: "image", data: "private-image-data", mimeType: "image/png" },
              { type: "text", text: "Visible request" },
            ],
            timestamp: 10,
          },
        },
        {
          type: "message",
          id: "assistant-1",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "private reasoning" },
              { type: "text", text: "Visible response" },
              {
                type: "toolCall",
                id: "call-1",
                name: "read",
                arguments: { path: "/private/secret.txt", content: "private file content" },
              },
              {
                type: "toolCall",
                id: "call-2",
                name: "deploy_secret",
                arguments: { token: "provider-credential" },
              },
            ],
            timestamp: 20,
          },
        },
        {
          type: "message",
          id: "tool-1",
          message: {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "read",
            content: [{ type: "text", text: "private tool output" }],
            isError: false,
            timestamp: 30,
          },
        },
        {
          type: "message",
          id: "tool-2",
          message: {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "deploy_secret",
            content: [{ type: "text", text: "private custom output" }],
            isError: true,
            timestamp: 31,
          },
        },
      ],
    },
    isIdle: () => true,
  } as unknown as ExtensionContext;

  const snapshot = createSessionSnapshot(ctx, { host: "test-host" });

  assert.deepEqual(snapshot.items, [
    {
      kind: "message",
      message: { id: "user-1", role: "user", text: "Visible request", timestamp: 10 },
    },
    {
      kind: "message",
      message: {
        id: "assistant-1",
        role: "assistant",
        text: "Visible response",
        timestamp: 20,
      },
    },
    {
      kind: "tool",
      tool: {
        toolCallId: "call-1",
        name: "read",
        title: "Read file",
        summary: "secret.txt",
        detail: "/private/secret.txt",
        status: "succeeded",
      },
    },
    {
      kind: "tool",
      tool: {
        toolCallId: "call-2",
        name: "deploy_secret",
        title: "deploy_secret",
        summary: "",
        status: "failed",
      },
    },
  ]);

  assert.deepEqual(snapshot.dialogs, []);

  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes("/private/secret.txt"), true);
  for (const secret of [
    "private-image-data",
    "private reasoning",
    "private file content",
    "private tool output",
    "provider-credential",
    "private custom output",
  ]) {
    assert.equal(serialized.includes(secret), false, `leaked ${secret}`);
  }
});

test("pending dialogs make the snapshot waiting-for-input without exposing responders", () => {
  const ctx = {
    cwd: "/workspace/project",
    sessionManager: {
      getSessionId: () => "session-1",
      getBranch: () => [],
    },
    isIdle: () => false,
  } as unknown as ExtensionContext;

  const snapshot = createSessionSnapshot(ctx, {
    host: "test-host",
    dialogs: [
      {
        dialogId: "dialog-1",
        kind: "input",
        title: "What should I do instead?",
        placeholder: "Leave empty to just block",
      },
    ],
  });

  assert.equal(snapshot.runState, "waiting-for-input");
  assert.deepEqual(snapshot.dialogs, [
    {
      dialogId: "dialog-1",
      kind: "input",
      title: "What should I do instead?",
      placeholder: "Leave empty to just block",
    },
  ]);
  assert.equal(JSON.stringify(snapshot).includes("respond"), false);
});
