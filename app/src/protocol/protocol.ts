export const PROTOCOL_VERSION = 1 as const;
export const MAX_MESSAGE_TEXT_LENGTH = 65_536;

export interface WireEnvelope<TType extends string = string, TPayload = unknown> {
  v: typeof PROTOCOL_VERSION;
  id: string;
  type: TType;
  timestamp: number;
  payload: TPayload;
}

export type RunState = 'idle' | 'running' | 'waiting-for-input';
export type MessageCompletionStatus = 'completed' | 'aborted' | 'failed';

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
  runState: RunState;
  messages: SnapshotMessage[];
  truncated: boolean;
}

export interface SessionStatePayload {
  runState: RunState;
}

export interface MessageStartedPayload {
  message: SnapshotMessage;
}

export interface MessageDeltaPayload {
  messageId: string;
  delta: string;
  timestamp: number;
}

export interface MessageCompletedPayload {
  messageId: string;
  text: string;
  status: MessageCompletionStatus;
}

export interface ProtocolErrorPayload {
  code: string;
  message: string;
  supportedVersion: number;
}

export type ServerMessage =
  | WireEnvelope<'pair.accepted', PairAcceptedPayload>
  | WireEnvelope<'session.snapshot', SessionSnapshotPayload>
  | WireEnvelope<'session.state', SessionStatePayload>
  | WireEnvelope<'message.started', MessageStartedPayload>
  | WireEnvelope<'message.delta', MessageDeltaPayload>
  | WireEnvelope<'message.completed', MessageCompletedPayload>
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
  if (
    !isLimitedString(value.id, 128) ||
    typeof value.timestamp !== 'number' ||
    !Number.isFinite(value.timestamp)
  ) {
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

  if (value.type === 'session.state') {
    if (!isRecord(value.payload) || !isRunState(value.payload.runState)) {
      throw new Error('The host sent an invalid session state.');
    }
    return value as unknown as ServerMessage;
  }

  if (value.type === 'message.started') {
    if (!isRecord(value.payload) || !isSnapshotMessage(value.payload.message, true)) {
      throw new Error('The host sent an invalid message start.');
    }
    return value as unknown as ServerMessage;
  }

  if (value.type === 'message.delta') {
    if (
      !isRecord(value.payload) ||
      !isLimitedString(value.payload.messageId, 128) ||
      !isText(value.payload.delta, false) ||
      typeof value.payload.timestamp !== 'number' ||
      !Number.isFinite(value.payload.timestamp)
    ) {
      throw new Error('The host sent an invalid message delta.');
    }
    return value as unknown as ServerMessage;
  }

  if (value.type === 'message.completed') {
    if (
      !isRecord(value.payload) ||
      !isLimitedString(value.payload.messageId, 128) ||
      !isText(value.payload.text, true) ||
      !isCompletionStatus(value.payload.status)
    ) {
      throw new Error('The host sent an invalid message completion.');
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
  if (!isRunState(value.runState)) return false;
  if (typeof value.truncated !== 'boolean' || !Array.isArray(value.messages)) return false;
  if (value.messages.length > 100) return false;

  return value.messages.every((message) => isSnapshotMessage(message, false));
}

function isSnapshotMessage(value: unknown, allowEmptyText: boolean): value is SnapshotMessage {
  return (
    isRecord(value) &&
    isLimitedString(value.id, 128) &&
    (value.role === 'user' || value.role === 'assistant') &&
    isText(value.text, allowEmptyText) &&
    typeof value.timestamp === 'number' &&
    Number.isFinite(value.timestamp)
  );
}

function isRunState(value: unknown): value is RunState {
  return value === 'idle' || value === 'running' || value === 'waiting-for-input';
}

function isCompletionStatus(value: unknown): value is MessageCompletionStatus {
  return value === 'completed' || value === 'aborted' || value === 'failed';
}

function isText(value: unknown, allowEmpty: boolean): value is string {
  return (
    typeof value === 'string' &&
    (allowEmpty || value.length > 0) &&
    value.length <= MAX_MESSAGE_TEXT_LENGTH
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLimitedString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}
