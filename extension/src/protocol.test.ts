import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_COMMENT_TEXT_BYTES,
  PROTOCOL_VERSION,
  parseClientMessage,
} from "./protocol.js";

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
  if (result.ok && result.message.type === "pair.request") {
    assert.equal(result.message.payload.token, "A".repeat(43));
  }
});

test("rejects unsupported versions and malformed tokens", () => {
  const versionResult = parseClientMessage(request({ v: 2 }));
  assert.equal(versionResult.ok, false);
  if (!versionResult.ok) assert.equal(versionResult.error.code, "unsupported_version");

  const tokenResult = parseClientMessage(request({ payload: { token: "short" } }));
  assert.equal(tokenResult.ok, false);
  if (!tokenResult.ok) assert.equal(tokenResult.error.code, "invalid_message");
});

test("accepts allowlisted interaction commands", () => {
  const commentResult = parseClientMessage(
    request({ type: "comment.send", payload: { text: "Please continue", mode: "auto" } }),
  );
  assert.equal(commentResult.ok, true);
  if (commentResult.ok) assert.equal(commentResult.message.type, "comment.send");

  const abortResult = parseClientMessage(request({ type: "run.abort", payload: {} }));
  assert.equal(abortResult.ok, true);
  if (abortResult.ok) assert.equal(abortResult.message.type, "run.abort");

  const dialogResult = parseClientMessage(
    request({ type: "dialog.respond", payload: { dialogId: "dialog-1", value: "Yes" } }),
  );
  assert.equal(dialogResult.ok, true);
  if (dialogResult.ok) assert.equal(dialogResult.message.type, "dialog.respond");

  const pingResult = parseClientMessage(request({ type: "ping", payload: {} }));
  assert.equal(pingResult.ok, true);
  if (pingResult.ok) assert.equal(pingResult.message.type, "ping");

  const emptyInputResult = parseClientMessage(
    request({ type: "dialog.respond", payload: { dialogId: "dialog-2", value: "" } }),
  );
  assert.equal(emptyInputResult.ok, true);
});

test("rejects malformed interaction payloads", () => {
  for (const payload of [
    { text: "", mode: "auto" },
    { text: "Please continue", mode: "later" },
    { text: "é".repeat(MAX_COMMENT_TEXT_BYTES / 2 + 1), mode: "auto" },
    { text: "Please continue", mode: "auto", rawArgs: {} },
  ]) {
    const result = parseClientMessage(request({ type: "comment.send", payload }));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, "invalid_message");
  }

  const abortResult = parseClientMessage(request({ type: "run.abort", payload: { force: true } }));
  assert.equal(abortResult.ok, false);

  for (const payload of [
    { dialogId: "", value: "Yes" },
    { dialogId: "dialog-1", value: null },
    { dialogId: "dialog-1", value: "x".repeat(9 * 1024) },
    { dialogId: "dialog-1", value: "Yes", rawResult: {} },
  ]) {
    const dialogResult = parseClientMessage(request({ type: "dialog.respond", payload }));
    assert.equal(dialogResult.ok, false);
  }

  const malformedPing = parseClientMessage(request({ type: "ping", payload: { value: 1 } }));
  assert.equal(malformedPing.ok, false);

  const extraEnvelopeField = parseClientMessage(request({ rawArguments: {} }));
  assert.equal(extraEnvelopeField.ok, false);
});

test("rejects unknown message types", () => {
  const result = parseClientMessage(request({ type: "shell.exec" }));
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "unknown_type");
});
