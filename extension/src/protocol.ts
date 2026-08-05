import { randomUUID } from "node:crypto";

export const PROTOCOL_VERSION = 1 as const;
export const MAX_CLIENT_MESSAGE_BYTES = 16 * 1024;
export const MAX_COMMENT_TEXT_BYTES = 8 * 1024;
export const MAX_DIALOG_ID_BYTES = 128;
export const MAX_DIALOG_TITLE_BYTES = 16 * 1024;
export const MAX_DIALOG_MESSAGE_BYTES = 8 * 1024;
export const MAX_DIALOG_INPUT_BYTES = 8 * 1024;
export const MAX_DIALOG_OPTION_BYTES = 1024;
export const MAX_DIALOG_OPTIONS = 32;
export const MAX_PENDING_DIALOGS = 32;
export const AUTHENTICATION_TIMEOUT_MS = 10_000;
export const HEARTBEAT_TIMEOUT_MS = 45_000;
export const CLIENT_RATE_WINDOW_MS = 10_000;
export const MAX_CLIENT_MESSAGES_PER_WINDOW = 60;
export const MAX_PENDING_CONNECTIONS = 8;
export const MAX_OUTBOUND_BUFFER_BYTES = 4 * 1024 * 1024;

export const CLOSE_CODES = {
  authenticationFailed: 4401,
  controllerAlreadyConnected: 4403,
  unsupportedVersion: 4406,
  authenticationTimeout: 4408,
  heartbeatTimeout: 4410,
  slowController: 4420,
  rateLimited: 4429,
} as const;

export interface WireEnvelope<TType extends string = string, TPayload = unknown> {
  v: typeof PROTOCOL_VERSION;
  id: string;
  type: TType;
  timestamp: number;
  payload: TPayload;
}

export type PairRequest = WireEnvelope<"pair.request", { token: string }>;
export type PingRequest = WireEnvelope<"ping", Record<string, never>>;
export type CommentDeliveryMode = "auto" | "steer" | "followUp";
export type CommentSendCommand = WireEnvelope<
  "comment.send",
  { text: string; mode: CommentDeliveryMode }
>;
export type RunAbortCommand = WireEnvelope<"run.abort", Record<string, never>>;
export type DialogValue = string | boolean;
export type DialogKind = "select" | "confirm" | "input" | "editor";

export interface DialogOption {
  label: string;
  value: DialogValue;
}

export interface DialogOpenedPayload {
  dialogId: string;
  kind: DialogKind;
  title: string;
  message?: string;
  options?: DialogOption[];
  prefill?: string;
  placeholder?: string;
}

export interface DialogResolvedPayload {
  dialogId: string;
}

export type DialogRespondCommand = WireEnvelope<
  "dialog.respond",
  { dialogId: string; value: DialogValue }
>;
export type PiInteractionCommand = CommentSendCommand | RunAbortCommand;
export type InteractionCommand = PiInteractionCommand | DialogRespondCommand;
export type ClientMessage = PairRequest | PingRequest | InteractionCommand;

export type CommandAckPayload = {
  commandType: InteractionCommand["type"];
  status: "accepted" | "rejected";
  message?: string;
};

export interface ProtocolParseError {
  code: "invalid_message" | "unsupported_version" | "unknown_type";
  message: string;
}

export type ProtocolParseResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; error: ProtocolParseError };

export function createEnvelope<TType extends string, TPayload>(
  type: TType,
  payload: TPayload,
  id: string = randomUUID(),
): WireEnvelope<TType, TPayload> {
  return {
    v: PROTOCOL_VERSION,
    id,
    type,
    timestamp: Date.now(),
    payload,
  };
}

export function parseClientMessage(text: string): ProtocolParseResult {
  if (Buffer.byteLength(text, "utf8") > MAX_CLIENT_MESSAGE_BYTES) {
    return invalid("Message exceeds the 16 KiB limit.");
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalid("Message is not valid JSON.");
  }

  if (!isRecord(value)) {
    return invalid("Message must be a JSON object.");
  }
  if (!hasExactKeys(value, ["v", "id", "type", "timestamp", "payload"])) {
    return invalid("Message envelope contains missing or unsupported fields.");
  }

  if (value.v !== PROTOCOL_VERSION) {
    return {
      ok: false,
      error: {
        code: "unsupported_version",
        message: `Protocol version ${String(value.v)} is not supported.`,
      },
    };
  }

  if (!isNonEmptyLimitedString(value.id, 128)) {
    return invalid("Message id is missing or invalid.");
  }

  if (typeof value.timestamp !== "number" || !Number.isFinite(value.timestamp)) {
    return invalid("Message timestamp is missing or invalid.");
  }

  if (value.type === "pair.request") {
    if (!hasExactKeys(value.payload, ["token"]) || !isPairingToken(value.payload.token)) {
      return invalid("pair.request payload is invalid.");
    }
    return { ok: true, message: value as unknown as PairRequest };
  }

  if (value.type === "ping") {
    if (!hasExactKeys(value.payload, [])) return invalid("ping payload is invalid.");
    return { ok: true, message: value as unknown as PingRequest };
  }

  if (value.type === "comment.send") {
    if (
      !hasExactKeys(value.payload, ["text", "mode"]) ||
      !isCommentText(value.payload.text) ||
      !isCommentDeliveryMode(value.payload.mode)
    ) {
      return invalid("comment.send payload is invalid.");
    }
    return { ok: true, message: value as unknown as CommentSendCommand };
  }

  if (value.type === "run.abort") {
    if (!hasExactKeys(value.payload, [])) return invalid("run.abort payload is invalid.");
    return { ok: true, message: value as unknown as RunAbortCommand };
  }

  if (value.type === "dialog.respond") {
    if (
      !hasExactKeys(value.payload, ["dialogId", "value"]) ||
      !isLimitedUtf8String(value.payload.dialogId, MAX_DIALOG_ID_BYTES, false) ||
      !isDialogResponseValue(value.payload.value)
    ) {
      return invalid("dialog.respond payload is invalid.");
    }
    return { ok: true, message: value as unknown as DialogRespondCommand };
  }

  return {
    ok: false,
    error: {
      code: "unknown_type",
      message: `Message type ${String(value.type)} is not supported.`,
    },
  };
}

export function isPairingToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

function isCommentText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    Buffer.byteLength(value, "utf8") <= MAX_COMMENT_TEXT_BYTES
  );
}

function isDialogResponseValue(value: unknown): value is DialogValue {
  return (
    typeof value === "boolean" ||
    isLimitedUtf8String(value, MAX_DIALOG_INPUT_BYTES, true)
  );
}

function isCommentDeliveryMode(value: unknown): value is CommentDeliveryMode {
  return value === "auto" || value === "steer" || value === "followUp";
}

function invalid(message: string): ProtocolParseResult {
  return { ok: false, error: { code: "invalid_message", message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: unknown, expected: string[]): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => keys.includes(key));
}

function isNonEmptyLimitedString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

function isLimitedUtf8String(
  value: unknown,
  maxBytes: number,
  allowEmpty: boolean,
): value is string {
  return (
    typeof value === "string" &&
    (allowEmpty || value.length > 0) &&
    Buffer.byteLength(value, "utf8") <= maxBytes
  );
}
