import type {
  MessageCompletedPayload,
  MessageDeltaPayload,
  MessageStartedPayload,
  RunState,
  SessionSnapshotPayload,
} from '@/src/protocol/protocol';

export type ConversationMessageStatus = 'streaming' | 'completed' | 'aborted' | 'failed';

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  status: ConversationMessageStatus;
}

export interface SessionControllerState {
  session: SessionSnapshotPayload['session'];
  runState: RunState;
  messages: ConversationMessage[];
  truncated: boolean;
}

export type SessionAction =
  | { type: 'snapshot'; snapshot: SessionSnapshotPayload }
  | { type: 'session.state'; runState: RunState }
  | { type: 'message.started'; payload: MessageStartedPayload }
  | { type: 'message.deltas'; deltas: MessageDeltaPayload[] }
  | { type: 'message.completed'; payload: MessageCompletedPayload };

export function createSessionState(snapshot: SessionSnapshotPayload): SessionControllerState {
  return {
    session: snapshot.session,
    runState: snapshot.runState,
    messages: snapshot.messages.map((message) => ({ ...message, status: 'completed' })),
    truncated: snapshot.truncated,
  };
}

export function sessionReducer(
  state: SessionControllerState | undefined,
  action: SessionAction,
): SessionControllerState | undefined {
  if (action.type === 'snapshot') return createSessionState(action.snapshot);
  if (!state) return state;

  switch (action.type) {
    case 'session.state':
      return { ...state, runState: action.runState };
    case 'message.started':
      return {
        ...state,
        messages: upsertStartedMessage(state.messages, action.payload),
      };
    case 'message.deltas':
      return {
        ...state,
        messages: action.deltas.reduce(applyDelta, state.messages),
      };
    case 'message.completed':
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.id === action.payload.messageId
            ? {
                ...message,
                text: action.payload.text,
                status: action.payload.status,
              }
            : message,
        ),
      };
  }
}

function upsertStartedMessage(
  messages: ConversationMessage[],
  payload: MessageStartedPayload,
): ConversationMessage[] {
  const index = messages.findIndex((message) => message.id === payload.message.id);
  const started: ConversationMessage = { ...payload.message, status: 'streaming' };
  if (index === -1) return [...messages, started];

  const next = [...messages];
  next[index] = started;
  return next;
}

function applyDelta(
  messages: ConversationMessage[],
  payload: MessageDeltaPayload,
): ConversationMessage[] {
  const index = messages.findIndex((message) => message.id === payload.messageId);
  if (index === -1) {
    return [
      ...messages,
      {
        id: payload.messageId,
        role: 'assistant',
        text: payload.delta,
        timestamp: payload.timestamp,
        status: 'streaming',
      },
    ];
  }

  const next = [...messages];
  next[index] = {
    ...next[index],
    text: next[index].text + payload.delta,
    status: 'streaming',
  };
  return next;
}
