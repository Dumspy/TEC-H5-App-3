import assert from "node:assert/strict";
import test from "node:test";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import {
  COMPANION_DIALOG_REQUEST_EVENT,
  COMPANION_DIALOG_RESOLVED_EVENT,
  PermissionDialogBridge,
} from "./permission-dialog-bridge.js";
import { createEnvelope, type DialogRespondCommand } from "./protocol.js";

function createEventHarness() {
  const handlers = new Map<string, Set<(data: unknown) => void>>();
  const events = {
    emit(channel: string, data: unknown) {
      for (const handler of handlers.get(channel) ?? []) handler(data);
    },
    on(channel: string, handler: (data: unknown) => void) {
      const current = handlers.get(channel) ?? new Set();
      current.add(handler);
      handlers.set(channel, current);
      return () => current.delete(handler);
    },
  };
  return { events, pi: { events } as Pick<ExtensionAPI, "events"> };
}

function dialogResponse(dialogId: string, value: string | boolean): DialogRespondCommand {
  return createEnvelope("dialog.respond", { dialogId, value });
}

test("projects pending requests and relays the first valid response", () => {
  const harness = createEventHarness();
  const opened: unknown[] = [];
  const resolved: string[] = [];
  const responses: unknown[] = [];
  let accepted = false;
  const bridge = new PermissionDialogBridge(harness.pi, {
    onOpened: (dialog) => opened.push(dialog),
    onResolved: (dialogId) => resolved.push(dialogId),
  });

  harness.events.emit(COMPANION_DIALOG_REQUEST_EVENT, {
    id: "dialog-1",
    kind: "select",
    title: "Permission required",
    options: [
      { label: "Yes", value: "Yes" },
      { label: "No", value: "No" },
    ],
    respond(value: unknown) {
      if (accepted) return false;
      accepted = true;
      responses.push(value);
      return true;
    },
  });

  assert.deepEqual(opened, [
    {
      dialogId: "dialog-1",
      kind: "select",
      title: "Permission required",
      options: [
        { label: "Yes", value: "Yes" },
        { label: "No", value: "No" },
      ],
    },
  ]);
  assert.deepEqual(bridge.getPendingDialogs(), opened);
  assert.deepEqual(bridge.respond(dialogResponse("dialog-1", "maybe")), {
    commandType: "dialog.respond",
    status: "rejected",
    message: "The response does not match this dialog.",
  });
  assert.equal(bridge.respond(dialogResponse("dialog-1", "Yes")).status, "accepted");
  assert.equal(bridge.respond(dialogResponse("dialog-1", "No")).status, "rejected");
  assert.deepEqual(responses, ["Yes"]);

  harness.events.emit(COMPANION_DIALOG_RESOLVED_EVENT, { id: "dialog-1" });
  assert.deepEqual(resolved, ["dialog-1"]);
  assert.equal(bridge.hasPendingDialogs(), false);
  bridge.dispose();
});

test("enforces creation order and preserves empty input responses", () => {
  const harness = createEventHarness();
  const responses: Array<[string, unknown]> = [];
  const bridge = new PermissionDialogBridge(harness.pi, {
    onOpened: () => undefined,
    onResolved: () => undefined,
  });

  for (const id of ["dialog-1", "dialog-2"]) {
    harness.events.emit(COMPANION_DIALOG_REQUEST_EVENT, {
      id,
      kind: "input",
      title: "What should I do instead?",
      placeholder: "Leave empty to block",
      respond(value: unknown) {
        responses.push([id, value]);
        return true;
      },
    });
  }

  assert.match(
    bridge.respond(dialogResponse("dialog-2", "later")).message ?? "",
    /earlier dialog/,
  );
  assert.equal(bridge.respond(dialogResponse("dialog-1", "")).status, "accepted");
  assert.deepEqual(responses, [["dialog-1", ""]]);
  bridge.dispose();
});

test("caps the pending remote queue without deciding extra terminal dialogs", () => {
  const harness = createEventHarness();
  const opened: string[] = [];
  const bridge = new PermissionDialogBridge(harness.pi, {
    onOpened: (dialog) => opened.push(dialog.dialogId),
    onResolved: () => undefined,
  });

  for (let index = 0; index < 33; index += 1) {
    harness.events.emit(COMPANION_DIALOG_REQUEST_EVENT, {
      id: `dialog-${index}`,
      kind: "input",
      title: "Response",
      respond: () => true,
    });
  }

  assert.equal(opened.length, 32);
  assert.equal(bridge.getPendingDialogs().length, 32);
  bridge.dispose();
});

test("ignores malformed or oversized event-bus requests", () => {
  const harness = createEventHarness();
  const opened: unknown[] = [];
  const bridge = new PermissionDialogBridge(harness.pi, {
    onOpened: (dialog) => opened.push(dialog),
    onResolved: () => undefined,
  });

  harness.events.emit(COMPANION_DIALOG_REQUEST_EVENT, {
    id: "dialog-1",
    kind: "select",
    title: "Missing options",
    respond: () => true,
  });
  harness.events.emit(COMPANION_DIALOG_REQUEST_EVENT, {
    id: "dialog-2",
    kind: "input",
    title: "x".repeat(17 * 1024),
    respond: () => true,
  });
  harness.events.emit(COMPANION_DIALOG_REQUEST_EVENT, {
    id: "dialog-3",
    kind: "input",
    title: "No responder",
  });

  assert.deepEqual(opened, []);
  assert.equal(bridge.hasPendingDialogs(), false);
  bridge.dispose();
});
