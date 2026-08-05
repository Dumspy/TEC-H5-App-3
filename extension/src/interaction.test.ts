import assert from "node:assert/strict";
import test from "node:test";

import { executeInteractionCommand, type InteractionActions } from "./interaction.js";
import { createEnvelope, type CommentDeliveryMode } from "./protocol.js";

function comment(text: string, mode: CommentDeliveryMode) {
  return createEnvelope("comment.send", { text, mode }, `comment-${mode}`);
}

function actions(idle: boolean) {
  const sent: Array<{ text: string; deliverAs?: "steer" | "followUp" }> = [];
  let abortCount = 0;
  const value: InteractionActions = {
    isIdle: () => idle,
    sendUserMessage: (text, options) => sent.push({ text, deliverAs: options?.deliverAs }),
    abort: () => {
      abortCount += 1;
    },
  };
  return { value, sent, abortCount: () => abortCount };
}

test("sends an idle auto comment as an immediate Pi user message", () => {
  const harness = actions(true);
  const acknowledgement = executeInteractionCommand(comment("Please continue", "auto"), harness.value);

  assert.deepEqual(harness.sent, [{ text: "Please continue", deliverAs: undefined }]);
  assert.equal(acknowledgement.status, "accepted");
  assert.equal(acknowledgement.message, "Comment sent.");
});

test("maps busy auto and steer comments to Pi steering delivery", () => {
  for (const mode of ["auto", "steer"] as const) {
    const harness = actions(false);
    const acknowledgement = executeInteractionCommand(comment("Focus here", mode), harness.value);

    assert.deepEqual(harness.sent, [{ text: "Focus here", deliverAs: "steer" }]);
    assert.equal(acknowledgement.status, "accepted");
  }
});

test("queues a busy follow-up through Pi followUp delivery", () => {
  const harness = actions(false);
  const acknowledgement = executeInteractionCommand(
    comment("Afterward, summarize", "followUp"),
    harness.value,
  );

  assert.deepEqual(harness.sent, [{ text: "Afterward, summarize", deliverAs: "followUp" }]);
  assert.equal(acknowledgement.message, "Follow-up comment queued.");
});

test("sends explicit modes immediately when Pi is idle", () => {
  for (const mode of ["steer", "followUp"] as const) {
    const harness = actions(true);
    executeInteractionCommand(comment("Start now", mode), harness.value);
    assert.deepEqual(harness.sent, [{ text: "Start now", deliverAs: undefined }]);
  }
});

test("aborts only when a run is active", () => {
  const idleHarness = actions(true);
  const idleAck = executeInteractionCommand(
    createEnvelope("run.abort", {}, "abort-idle"),
    idleHarness.value,
  );
  assert.equal(idleAck.status, "rejected");
  assert.equal(idleHarness.abortCount(), 0);

  const runningHarness = actions(false);
  const runningAck = executeInteractionCommand(
    createEnvelope("run.abort", {}, "abort-running"),
    runningHarness.value,
  );
  assert.equal(runningAck.status, "accepted");
  assert.equal(runningHarness.abortCount(), 1);
});
