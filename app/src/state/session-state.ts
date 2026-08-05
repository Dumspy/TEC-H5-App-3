import type {
  MessageCompletedPayload,
  MessageDeltaPayload,
  MessageStartedPayload,
  DialogOpenedPayload,
  RunState,
  SessionSnapshotPayload,
  ToolCompletedPayload,
  ToolStartedPayload,
  ToolStatus,
} from '@/src/protocol/protocol';

export type ConversationMessageStatus = 'streaming' | 'completed' | 'aborted' | 'failed';

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  status: ConversationMessageStatus;
}

export interface ConversationTool {
  toolCallId: string;
  name: string;
  title: string;
  summary: string;
  detail?: string;
  status: ToolStatus;
}

export type ConversationItem =
  | { kind: 'message'; message: ConversationMessage }
  | { kind: 'tool'; tool: ConversationTool };

export interface SessionControllerState {
  session: SessionSnapshotPayload['session'];
  runState: RunState;
  items: ConversationItem[];
  dialogs: DialogOpenedPayload[];
  truncated: boolean;
}

export type SessionAction =
  | { type: 'snapshot'; snapshot: SessionSnapshotPayload }
  | { type: 'session.state'; runState: RunState }
  | { type: 'message.started'; payload: MessageStartedPayload }
  | { type: 'message.deltas'; deltas: MessageDeltaPayload[] }
  | { type: 'message.completed'; payload: MessageCompletedPayload }
  | { type: 'tool.started'; payload: ToolStartedPayload }
  | { type: 'tool.completed'; payload: ToolCompletedPayload }
  | { type: 'dialog.opened'; payload: DialogOpenedPayload }
  | { type: 'dialog.resolved'; dialogId: string };

export function createSessionState(snapshot: SessionSnapshotPayload): SessionControllerState {
  return {
    session: snapshot.session,
    runState: snapshot.runState,
    items: snapshot.items.map((item): ConversationItem =>
      item.kind === 'message'
        ? {
            kind: 'message',
            message: { ...item.message, status: 'completed' },
          }
        : { kind: 'tool', tool: item.tool },
    ),
    dialogs: snapshot.dialogs,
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
        items: upsertStartedMessage(state.items, action.payload),
      };
    case 'message.deltas':
      return {
        ...state,
        items: action.deltas.reduce(applyDelta, state.items),
      };
    case 'message.completed':
      return {
        ...state,
        items: state.items.map((item) =>
          item.kind === 'message' && item.message.id === action.payload.messageId
            ? {
                kind: 'message',
                message: {
                  ...item.message,
                  text: action.payload.text,
                  status: action.payload.status,
                },
              }
            : item,
        ),
      };
    case 'tool.started':
      return {
        ...state,
        items: upsertTool(state.items, action.payload),
      };
    case 'tool.completed':
      return {
        ...state,
        items: updateTool(state.items, action.payload),
      };
    case 'dialog.opened':
      return {
        ...state,
        runState: 'waiting-for-input',
        dialogs: upsertDialog(state.dialogs, action.payload),
      };
    case 'dialog.resolved':
      return {
        ...state,
        dialogs: state.dialogs.filter((dialog) => dialog.dialogId !== action.dialogId),
      };
  }
}

function upsertDialog(
  dialogs: DialogOpenedPayload[],
  opened: DialogOpenedPayload,
): DialogOpenedPayload[] {
  const index = dialogs.findIndex((dialog) => dialog.dialogId === opened.dialogId);
  if (index === -1) return [...dialogs, opened];
  const next = [...dialogs];
  next[index] = opened;
  return next;
}

function upsertStartedMessage(
  items: ConversationItem[],
  payload: MessageStartedPayload,
): ConversationItem[] {
  const index = items.findIndex(
    (item) => item.kind === 'message' && item.message.id === payload.message.id,
  );
  const started: ConversationItem = {
    kind: 'message',
    message: { ...payload.message, status: 'streaming' },
  };
  if (index === -1) return [...items, started];

  const next = [...items];
  next[index] = started;
  return next;
}

function applyDelta(items: ConversationItem[], payload: MessageDeltaPayload): ConversationItem[] {
  const index = items.findIndex(
    (item) => item.kind === 'message' && item.message.id === payload.messageId,
  );
  if (index === -1) {
    return [
      ...items,
      {
        kind: 'message',
        message: {
          id: payload.messageId,
          role: 'assistant',
          text: payload.delta,
          timestamp: payload.timestamp,
          status: 'streaming',
        },
      },
    ];
  }

  const item = items[index];
  if (item.kind !== 'message') return items;

  const next = [...items];
  next[index] = {
    kind: 'message',
    message: {
      ...item.message,
      text: item.message.text + payload.delta,
      status: 'streaming',
    },
  };
  return next;
}

function upsertTool(items: ConversationItem[], payload: ToolStartedPayload): ConversationItem[] {
  const index = items.findIndex(
    (item) => item.kind === 'tool' && item.tool.toolCallId === payload.toolCallId,
  );
  const started: ConversationItem = { kind: 'tool', tool: payload };
  if (index === -1) return [...items, started];

  const next = [...items];
  next[index] = started;
  return next;
}

function updateTool(items: ConversationItem[], payload: ToolCompletedPayload): ConversationItem[] {
  return items.map((item) =>
    item.kind === 'tool' && item.tool.toolCallId === payload.toolCallId
      ? {
          kind: 'tool',
          tool: {
            ...item.tool,
            ...payload,
            ...(payload.detail === undefined && item.tool.detail
              ? { detail: item.tool.detail }
              : {}),
          },
        }
      : item,
  );
}
