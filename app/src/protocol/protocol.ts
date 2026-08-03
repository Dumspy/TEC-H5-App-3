export const PROTOCOL_VERSION = 1 as const;

export interface WireEnvelope<TType extends string = string, TPayload = unknown> {
  v: typeof PROTOCOL_VERSION;
  id: string;
  type: TType;
  timestamp: number;
  payload: TPayload;
}

export interface PairAcceptedPayload {
  sessionId: string;
  protocolVersion: typeof PROTOCOL_VERSION;
}

export interface SnapshotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
}

export interface SessionSnapshotPayload {
  session: {
    id: string;
    name?: string;
    host: string;
  };
  runState: 'idle' | 'running';
  messages: SnapshotMessage[];
  truncated: boolean;
}

export interface ProtocolErrorPayload {
  code: string;
  message: string;
  supportedVersion: number;
}

export type ServerMessage =
  | WireEnvelope<'pair.accepted', PairAcceptedPayload>
  | WireEnvelope<'session.snapshot', SessionSnapshotPayload>
  | WireEnvelope<'protocol.error', ProtocolErrorPayload>;

export function createPairRequest(token: string): WireEnvelope<'pair.request', { token: string }> {
  return {
    v: PROTOCOL_VERSION,
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    type: 'pair.request',
    timestamp: Date.now(),
    payload: { token },
  };
}

export function parseServerMessage(raw: string): ServerMessage {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('The host sent invalid JSON.');
  }

  if (!isRecord(value)) throw new Error('The host sent an invalid protocol message.');
  if (value.v !== PROTOCOL_VERSION) {
    throw new Error(`Protocol mismatch: the app supports v1, but received v${String(value.v)}.`);
  }
  if (!isLimitedString(value.id, 128) || typeof value.timestamp !== 'number') {
    throw new Error('The host sent an invalid protocol envelope.');
  }

  if (value.type === 'pair.accepted') {
    if (
      !isRecord(value.payload) ||
      !isLimitedString(value.payload.sessionId, 128) ||
      value.payload.protocolVersion !== PROTOCOL_VERSION
    ) {
      throw new Error('The host sent an invalid pairing acknowledgement.');
    }
    return value as unknown as ServerMessage;
  }

  if (value.type === 'session.snapshot') {
    if (!isSessionSnapshot(value.payload)) {
      throw new Error('The host sent an invalid session snapshot.');
    }
    return value as unknown as ServerMessage;
  }

  if (value.type === 'protocol.error') {
    if (
      !isRecord(value.payload) ||
      !isLimitedString(value.payload.code, 128) ||
      !isLimitedString(value.payload.message, 512) ||
      typeof value.payload.supportedVersion !== 'number'
    ) {
      throw new Error('The host sent an invalid protocol error.');
    }
    return value as unknown as ServerMessage;
  }

  throw new Error(`The host sent an unsupported message type: ${String(value.type)}.`);
}

function isSessionSnapshot(value: unknown): value is SessionSnapshotPayload {
  if (!isRecord(value) || !isRecord(value.session)) return false;
  if (!isLimitedString(value.session.id, 128) || !isLimitedString(value.session.host, 120)) {
    return false;
  }
  if (value.session.name !== undefined && !isLimitedString(value.session.name, 120)) return false;
  if (value.runState !== 'idle' && value.runState !== 'running') return false;
  if (typeof value.truncated !== 'boolean' || !Array.isArray(value.messages)) return false;
  if (value.messages.length > 100) return false;

  return value.messages.every(
    (message) =>
      isRecord(message) &&
      isLimitedString(message.id, 128) &&
      (message.role === 'user' || message.role === 'assistant') &&
      typeof message.text === 'string' &&
      message.text.length <= 65_536 &&
      typeof message.timestamp === 'number' &&
      Number.isFinite(message.timestamp),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLimitedString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}
