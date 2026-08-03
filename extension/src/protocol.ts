import { randomUUID } from "node:crypto";

export const PROTOCOL_VERSION = 1 as const;
export const MAX_CLIENT_MESSAGE_BYTES = 16 * 1024;
export const AUTHENTICATION_TIMEOUT_MS = 10_000;

export const CLOSE_CODES = {
  authenticationFailed: 4401,
  controllerAlreadyConnected: 4403,
  unsupportedVersion: 4406,
  authenticationTimeout: 4408,
} as const;

export interface WireEnvelope<TType extends string = string, TPayload = unknown> {
  v: typeof PROTOCOL_VERSION;
  id: string;
  type: TType;
  timestamp: number;
  payload: TPayload;
}

export type PairRequest = WireEnvelope<"pair.request", { token: string }>;

export type ClientMessage = PairRequest;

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
): WireEnvelope<TType, TPayload> {
  return {
    v: PROTOCOL_VERSION,
    id: randomUUID(),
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

  if (value.type !== "pair.request") {
    return {
      ok: false,
      error: {
        code: "unknown_type",
        message: `Message type ${String(value.type)} is not supported before authentication.`,
      },
    };
  }

  if (!isRecord(value.payload) || !isPairingToken(value.payload.token)) {
    return invalid("pair.request payload is invalid.");
  }

  return {
    ok: true,
    message: value as unknown as PairRequest,
  };
}

export function isPairingToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

function invalid(message: string): ProtocolParseResult {
  return { ok: false, error: { code: "invalid_message", message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyLimitedString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}
