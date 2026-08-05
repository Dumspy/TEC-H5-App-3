export const PROTOCOL_VERSION = 1 as const;
export const MAX_MESSAGE_TEXT_LENGTH = 65_536;
export const MAX_COMMENT_TEXT_BYTES = 8 * 1024;
export const MAX_TOOL_NAME_LENGTH = 64;
export const MAX_TOOL_TITLE_LENGTH = 80;
export const MAX_TOOL_SUMMARY_LENGTH = 256;
export const MAX_TOOL_DETAIL_LENGTH = 4 * 1024;

export interface WireEnvelope<TType extends string = string, TPayload = unknown> {
  v: typeof PROTOCOL_VERSION;
  id: string;
  type: TType;
  timestamp: number;
  payload: TPayload;
}

export type RunState = 'idle' | 'running' | 'waiting-for-input';
export type MessageCompletionStatus = 'completed' | 'aborted' | 'failed';
export type CommentDeliveryMode = 'auto' | 'steer' | 'followUp';
export type InteractionCommandType = 'comment.send' | 'run.abort';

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

export type SnapshotItem =
  | { kind: 'message'; message: SnapshotMessage }
  | { kind: 'tool'; tool: ToolSnapshotPayload };

export interface SessionSnapshotPayload {
  session: {
    id: string;
    name?: string;
    host: string;
  };
  runState: RunState;
  items: SnapshotItem[];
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

export type ToolStatus = 'running' | 'succeeded' | 'failed';

export interface ToolSnapshotPayload {
  toolCallId: string;
  name: string;
  title: string;
  summary: string;
  detail?: string;
  status: ToolStatus;
}

export interface ToolStartedPayload extends Omit<ToolSnapshotPayload, 'status'> {
  status: 'running';
}

export interface ToolCompletedPayload extends Omit<ToolSnapshotPayload, 'status'> {
  status: 'succeeded' | 'failed';
}

export interface CommandAckPayload {
  commandType: InteractionCommandType;
  status: 'accepted' | 'rejected';
  message?: string;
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
  | WireEnvelope<'tool.started', ToolStartedPayload>
  | WireEnvelope<'tool.completed', ToolCompletedPayload>
  | WireEnvelope<'command.ack', CommandAckPayload>
  | WireEnvelope<'protocol.error', ProtocolErrorPayload>;

export function createPairRequest(token: string): WireEnvelope<'pair.request', { token: string }> {
  return createClientEnvelope('pair.request', { token });
}

export function createCommentCommand(
  text: string,
  mode: CommentDeliveryMode,
): WireEnvelope<'comment.send', { text: string; mode: CommentDeliveryMode }> {
  if (text.trim().length === 0) throw new Error('Enter a comment before sending.');
  if (utf8ByteLength(text) > MAX_COMMENT_TEXT_BYTES) {
    throw new Error('Comments are limited to 8 KiB of text.');
  }
  return createClientEnvelope('comment.send', { text, mode });
}

export function createAbortCommand(): WireEnvelope<'run.abort', Record<string, never>> {
  return createClientEnvelope('run.abort', {});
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

  if (value.type === 'tool.started') {
    if (!isToolPayload(value.payload) || value.payload.status !== 'running') {
      throw new Error('The host sent an invalid tool start.');
    }
    return value as unknown as ServerMessage;
  }

  if (value.type === 'tool.completed') {
    if (!isToolPayload(value.payload) || value.payload.status === 'running') {
      throw new Error('The host sent an invalid tool completion.');
    }
    return value as unknown as ServerMessage;
  }

  if (value.type === 'command.ack') {
    if (!isCommandAck(value.payload)) {
      throw new Error('The host sent an invalid command acknowledgement.');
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

function createClientEnvelope<TType extends string, TPayload>(
  type: TType,
  payload: TPayload,
): WireEnvelope<TType, TPayload> {
  return {
    v: PROTOCOL_VERSION,
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    type,
    timestamp: Date.now(),
    payload,
  };
}

function isCommandAck(value: unknown): value is CommandAckPayload {
  if (!isRecord(value)) return false;
  const allowedFields = new Set(['commandType', 'status', 'message']);
  const fields = Object.keys(value);
  return (
    (fields.length === 2 || fields.length === 3) &&
    fields.every((field) => allowedFields.has(field)) &&
    (value.commandType === 'comment.send' || value.commandType === 'run.abort') &&
    (value.status === 'accepted' || value.status === 'rejected') &&
    (value.message === undefined || isLimitedString(value.message, 512))
  );
}

function isSessionSnapshot(value: unknown): value is SessionSnapshotPayload {
  if (!isRecord(value) || !isRecord(value.session)) return false;
  if (!isLimitedString(value.session.id, 128) || !isLimitedString(value.session.host, 120)) {
    return false;
  }
  if (value.session.name !== undefined && !isLimitedString(value.session.name, 120)) return false;
  if (!isRunState(value.runState)) return false;
  if (typeof value.truncated !== 'boolean' || !Array.isArray(value.items)) return false;
  if (value.items.length > 100) return false;

  return value.items.every(isSnapshotItem);
}

function isSnapshotItem(value: unknown): value is SnapshotItem {
  if (!isRecord(value) || Object.keys(value).length !== 2) return false;
  if (value.kind === 'message') return isSnapshotMessage(value.message, false);
  if (value.kind === 'tool') return isToolPayload(value.tool);
  return false;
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

function isToolPayload(
  value: unknown,
): value is ToolStartedPayload | ToolCompletedPayload {
  if (!isRecord(value)) return false;

  const allowedFields = new Set(['toolCallId', 'name', 'title', 'summary', 'detail', 'status']);
  const fields = Object.keys(value);
  return (
    (fields.length === 5 || fields.length === 6) &&
    fields.every((field) => allowedFields.has(field)) &&
    isLimitedUtf8String(value.toolCallId, 128) &&
    isLimitedUtf8String(value.name, MAX_TOOL_NAME_LENGTH) &&
    isLimitedUtf8String(value.title, MAX_TOOL_TITLE_LENGTH) &&
    typeof value.summary === 'string' &&
    utf8ByteLength(value.summary) <= MAX_TOOL_SUMMARY_LENGTH &&
    (value.detail === undefined ||
      isLimitedUtf8String(value.detail, MAX_TOOL_DETAIL_LENGTH)) &&
    isToolStatus(value.status)
  );
}

function isToolStatus(value: unknown): value is ToolStatus {
  return value === 'running' || value === 'succeeded' || value === 'failed';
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

function isLimitedUtf8String(value: unknown, maxBytes: number): value is string {
  return typeof value === 'string' && value.length > 0 && utf8ByteLength(value) <= maxBytes;
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
