import assert from "node:assert/strict";
import test from "node:test";

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { createSessionSnapshot } from "./project-session.js";

test("snapshot projects only visible user and assistant text", () => {
  const ctx = {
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
              { type: "toolCall", id: "call-1", name: "read", arguments: { path: "/secret" } },
            ],
            timestamp: 20,
          },
        },
        {
          type: "message",
          id: "tool-1",
          message: {
            role: "toolResult",
            content: [{ type: "text", text: "private tool output" }],
            timestamp: 30,
          },
        },
      ],
    },
    isIdle: () => true,
  } as unknown as ExtensionContext;

  const snapshot = createSessionSnapshot(ctx, { host: "test-host" });

  assert.deepEqual(snapshot.messages, [
    { id: "user-1", role: "user", text: "Visible request", timestamp: 10 },
    { id: "assistant-1", role: "assistant", text: "Visible response", timestamp: 20 },
  ]);
  assert.equal(JSON.stringify(snapshot).includes("private reasoning"), false);
  assert.equal(JSON.stringify(snapshot).includes("private tool output"), false);
  assert.equal(JSON.stringify(snapshot).includes("/secret"), false);
});
