import assert from "node:assert/strict";
import test from "node:test";

import { PROTOCOL_VERSION, parseClientMessage } from "./protocol.js";

function request(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    v: PROTOCOL_VERSION,
    id: "request-1",
    type: "pair.request",
    timestamp: Date.now(),
    payload: { token: "A".repeat(43) },
    ...overrides,
  });
}

test("accepts a valid pair request", () => {
  const result = parseClientMessage(request());
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.message.payload.token, "A".repeat(43));
});

test("rejects unsupported versions and malformed tokens", () => {
  const versionResult = parseClientMessage(request({ v: 2 }));
  assert.equal(versionResult.ok, false);
  if (!versionResult.ok) assert.equal(versionResult.error.code, "unsupported_version");

  const tokenResult = parseClientMessage(request({ payload: { token: "short" } }));
  assert.equal(tokenResult.ok, false);
  if (!tokenResult.ok) assert.equal(tokenResult.error.code, "invalid_message");
});

test("rejects unknown first-message types", () => {
  const result = parseClientMessage(request({ type: "ping" }));
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "unknown_type");
});
