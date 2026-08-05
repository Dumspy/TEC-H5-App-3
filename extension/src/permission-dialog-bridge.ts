import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import {
  MAX_DIALOG_ID_BYTES,
  MAX_DIALOG_INPUT_BYTES,
  MAX_DIALOG_MESSAGE_BYTES,
  MAX_DIALOG_OPTION_BYTES,
  MAX_DIALOG_OPTIONS,
  MAX_DIALOG_TITLE_BYTES,
  MAX_PENDING_DIALOGS,
  type CommandAckPayload,
  type DialogOpenedPayload,
  type DialogRespondCommand,
  type DialogValue,
} from "./protocol.js";

export const COMPANION_DIALOG_REQUEST_EVENT = "companion:dialog:request";
export const COMPANION_DIALOG_RESOLVED_EVENT = "companion:dialog:resolved";

interface InternalDialogOption {
  label: unknown;
  value: unknown;
}

interface InternalDialogRequest {
  id?: unknown;
  kind?: unknown;
  title?: unknown;
  message?: unknown;
  options?: unknown;
  prefill?: unknown;
  placeholder?: unknown;
  respond?: unknown;
}

interface PendingDialog {
  projection: DialogOpenedPayload;
  respond: (value: unknown) => boolean;
}

interface PermissionDialogBridgeOptions {
  onOpened: (dialog: DialogOpenedPayload) => void;
  onResolved: (dialogId: string) => void;
}

/** Bridges cooperating in-process dialog producers onto Companion's wire projection. */
export class PermissionDialogBridge {
  private readonly pending = new Map<string, PendingDialog>();
  private readonly unsubscribeRequest: () => void;
  private readonly unsubscribeResolved: () => void;

  constructor(pi: Pick<ExtensionAPI, "events">, private readonly options: PermissionDialogBridgeOptions) {
    this.unsubscribeRequest = pi.events.on(COMPANION_DIALOG_REQUEST_EVENT, (data) => {
      this.handleRequest(data);
    });
    this.unsubscribeResolved = pi.events.on(COMPANION_DIALOG_RESOLVED_EVENT, (data) => {
      this.handleResolved(data);
    });
  }

  getPendingDialogs(): DialogOpenedPayload[] {
    return [...this.pending.values()].map(({ projection }) => projection);
  }

  hasPendingDialogs(): boolean {
    return this.pending.size > 0;
  }

  respond(command: DialogRespondCommand): CommandAckPayload {
    const first = this.pending.values().next().value as PendingDialog | undefined;
    const pending = this.pending.get(command.payload.dialogId);

    if (!pending) {
      return {
        commandType: "dialog.respond",
        status: "rejected",
        message: "This dialog is no longer pending.",
      };
    }
    if (pending !== first) {
      return {
        commandType: "dialog.respond",
        status: "rejected",
        message: "An earlier dialog must be answered first.",
      };
    }
    if (!isResponseForDialog(pending.projection, command.payload.value)) {
      return {
        commandType: "dialog.respond",
        status: "rejected",
        message: "The response does not match this dialog.",
      };
    }

    try {
      if (!pending.respond(command.payload.value)) {
        return {
          commandType: "dialog.respond",
          status: "rejected",
          message: "This dialog was already resolved.",
        };
      }
    } catch {
      return {
        commandType: "dialog.respond",
        status: "rejected",
        message: "The dialog producer rejected the response.",
      };
    }

    return {
      commandType: "dialog.respond",
      status: "accepted",
      message: "Dialog response delivered.",
    };
  }

  dispose(): void {
    this.unsubscribeRequest();
    this.unsubscribeResolved();
    this.pending.clear();
  }

  private handleRequest(data: unknown): void {
    if (this.pending.size >= MAX_PENDING_DIALOGS) return;
    const projected = projectDialogRequest(data);
    if (!projected || this.pending.has(projected.projection.dialogId)) return;
    this.pending.set(projected.projection.dialogId, projected);
    this.options.onOpened(projected.projection);
  }

  private handleResolved(data: unknown): void {
    if (!isRecord(data) || !isBoundedString(data.id, MAX_DIALOG_ID_BYTES, false)) return;
    if (!this.pending.delete(data.id)) return;
    this.options.onResolved(data.id);
  }
}

export function projectDialogRequest(data: unknown): PendingDialog | undefined {
  if (!isRecord(data)) return undefined;
  const request = data as InternalDialogRequest;
  if (
    !isBoundedString(request.id, MAX_DIALOG_ID_BYTES, false) ||
    !isDialogKind(request.kind) ||
    !isBoundedString(request.title, MAX_DIALOG_TITLE_BYTES, false) ||
    typeof request.respond !== "function"
  ) {
    return undefined;
  }
  if (
    request.message !== undefined &&
    !isBoundedString(request.message, MAX_DIALOG_MESSAGE_BYTES, true)
  ) {
    return undefined;
  }
  if (
    request.prefill !== undefined &&
    !isBoundedString(request.prefill, MAX_DIALOG_INPUT_BYTES, true)
  ) {
    return undefined;
  }
  if (
    request.placeholder !== undefined &&
    !isBoundedString(request.placeholder, MAX_DIALOG_OPTION_BYTES, true)
  ) {
    return undefined;
  }

  let options: DialogOpenedPayload["options"];
  if (request.kind === "select" || request.kind === "confirm") {
    if (
      !Array.isArray(request.options) ||
      request.options.length === 0 ||
      request.options.length > MAX_DIALOG_OPTIONS
    ) {
      return undefined;
    }
    options = [];
    for (const value of request.options) {
      if (!isRecord(value)) return undefined;
      const option = value as unknown as InternalDialogOption;
      if (
        !isBoundedString(option.label, MAX_DIALOG_OPTION_BYTES, false) ||
        !isBoundedDialogValue(option.value, MAX_DIALOG_OPTION_BYTES)
      ) {
        return undefined;
      }
      options.push({ label: option.label, value: option.value });
    }
  } else if (request.options !== undefined) {
    return undefined;
  }

  return {
    projection: {
      dialogId: request.id,
      kind: request.kind,
      title: request.title,
      ...(request.message === undefined ? {} : { message: request.message }),
      ...(options === undefined ? {} : { options }),
      ...(request.prefill === undefined ? {} : { prefill: request.prefill }),
      ...(request.placeholder === undefined ? {} : { placeholder: request.placeholder }),
    },
    respond: request.respond as (value: unknown) => boolean,
  };
}

function isResponseForDialog(dialog: DialogOpenedPayload, value: DialogValue): boolean {
  if (dialog.kind === "select" || dialog.kind === "confirm") {
    return dialog.options?.some((option) => option.value === value) ?? false;
  }
  return typeof value === "string";
}

function isDialogKind(value: unknown): value is DialogOpenedPayload["kind"] {
  return value === "select" || value === "confirm" || value === "input" || value === "editor";
}

function isBoundedDialogValue(value: unknown, maxBytes: number): value is DialogValue {
  return typeof value === "boolean" || isBoundedString(value, maxBytes, true);
}

function isBoundedString(value: unknown, maxBytes: number, allowEmpty: boolean): value is string {
  return (
    typeof value === "string" &&
    (allowEmpty || value.length > 0) &&
    Buffer.byteLength(value, "utf8") <= maxBytes
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
