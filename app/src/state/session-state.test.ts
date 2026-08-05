import assert from 'node:assert/strict';
import test from 'node:test';

import { sessionReducer } from './session-state';

const snapshot = {
  session: { id: 'session-1', host: 'test-host' },
  runState: 'idle' as const,
  items: [
    {
      kind: 'message' as const,
      message: { id: 'user-1', role: 'user' as const, text: 'Question', timestamp: 10 },
    },
  ],
  dialogs: [],
  truncated: false,
};

test('reduces a snapshot followed by streaming deltas and completion', () => {
  let state = sessionReducer(undefined, { type: 'snapshot', snapshot });
  state = sessionReducer(state, { type: 'session.state', runState: 'running' });
  state = sessionReducer(state, {
    type: 'message.started',
    payload: {
      message: { id: 'assistant-1', role: 'assistant', text: '', timestamp: 20 },
    },
  });
  state = sessionReducer(state, {
    type: 'message.deltas',
    deltas: [
      { messageId: 'assistant-1', delta: 'Hello', timestamp: 20 },
      { messageId: 'assistant-1', delta: ' world', timestamp: 20 },
    ],
  });
  state = sessionReducer(state, {
    type: 'message.completed',
    payload: { messageId: 'assistant-1', text: 'Hello world', status: 'completed' },
  });
  state = sessionReducer(state, { type: 'session.state', runState: 'idle' });

  assert.equal(state?.runState, 'idle');
  assert.deepEqual(state?.items, [
    {
      kind: 'message',
      message: {
        id: 'user-1',
        role: 'user',
        text: 'Question',
        timestamp: 10,
        status: 'completed',
      },
    },
    {
      kind: 'message',
      message: {
        id: 'assistant-1',
        role: 'assistant',
        text: 'Hello world',
        timestamp: 20,
        status: 'completed',
      },
    },
  ]);
});

test('restores historical tool cards from the initial snapshot', () => {
  const historicalSnapshot = {
    ...snapshot,
    items: [
      ...snapshot.items,
      {
        kind: 'tool' as const,
        tool: {
          toolCallId: 'historical-tool',
          name: 'bash',
          title: 'Run command',
          summary: 'pnpm test',
          detail: 'pnpm test --filter companion',
          status: 'succeeded' as const,
        },
      },
    ],
  };

  const state = sessionReducer(undefined, { type: 'snapshot', snapshot: historicalSnapshot });

  assert.deepEqual(state?.items.at(-1), historicalSnapshot.items.at(-1));
});

test('uses a delta to recover a stream whose start event was missed', () => {
  let state = sessionReducer(undefined, { type: 'snapshot', snapshot });
  state = sessionReducer(state, {
    type: 'message.deltas',
    deltas: [{ messageId: 'assistant-2', delta: 'Recovered', timestamp: 30 }],
  });

  assert.deepEqual(state?.items.at(-1), {
    kind: 'message',
    message: {
      id: 'assistant-2',
      role: 'assistant',
      text: 'Recovered',
      timestamp: 30,
      status: 'streaming',
    },
  });
});

test('interleaves compact tool cards and updates completion status in place', () => {
  let state = sessionReducer(undefined, { type: 'snapshot', snapshot });
  state = sessionReducer(state, {
    type: 'message.started',
    payload: {
      message: { id: 'assistant-1', role: 'assistant', text: '', timestamp: 20 },
    },
  });
  state = sessionReducer(state, {
    type: 'tool.started',
    payload: {
      toolCallId: 'tool-1',
      name: 'read',
      title: 'Read file',
      summary: 'secret.txt',
      detail: '/Users/example/Documents/private/secret.txt',
      status: 'running',
    },
  });
  state = sessionReducer(state, {
    type: 'tool.completed',
    payload: {
      toolCallId: 'tool-1',
      name: 'read',
      title: 'Read file',
      summary: 'secret.txt',
      status: 'succeeded',
    },
  });

  assert.deepEqual(state?.items.map((item) => item.kind), ['message', 'message', 'tool']);
  assert.deepEqual(state?.items.at(-1), {
    kind: 'tool',
    tool: {
      toolCallId: 'tool-1',
      name: 'read',
      title: 'Read file',
      summary: 'secret.txt',
      detail: '/Users/example/Documents/private/secret.txt',
      status: 'succeeded',
    },
  });
  assert.deepEqual(Object.keys(state?.items.at(-1) ?? {}), ['kind', 'tool']);
});

test('queues dialogs in creation order and removes only the resolved dialog', () => {
  let state = sessionReducer(undefined, { type: 'snapshot', snapshot });
  state = sessionReducer(state, {
    type: 'dialog.opened',
    payload: {
      dialogId: 'dialog-1',
      kind: 'select',
      title: 'Permission required',
      options: [
        { label: 'Yes', value: 'Yes' },
        { label: 'No', value: 'No' },
      ],
    },
  });
  state = sessionReducer(state, {
    type: 'dialog.opened',
    payload: {
      dialogId: 'dialog-2',
      kind: 'input',
      title: 'What should I do instead?',
    },
  });

  assert.equal(state?.runState, 'waiting-for-input');
  assert.deepEqual(state?.dialogs.map((dialog) => dialog.dialogId), ['dialog-1', 'dialog-2']);

  state = sessionReducer(state, { type: 'dialog.resolved', dialogId: 'dialog-1' });
  assert.deepEqual(state?.dialogs.map((dialog) => dialog.dialogId), ['dialog-2']);
});

test('a reconnect snapshot replaces stale items and resolved dialogs', () => {
  let state = sessionReducer(undefined, {
    type: 'snapshot',
    snapshot: {
      ...snapshot,
      dialogs: [{ dialogId: 'stale-dialog', kind: 'input' as const, title: 'Stale request' }],
    },
  });
  state = sessionReducer(state, {
    type: 'message.deltas',
    deltas: [{ messageId: 'missed-stream', delta: 'Possibly stale', timestamp: 20 }],
  });

  state = sessionReducer(state, {
    type: 'snapshot',
    snapshot: {
      ...snapshot,
      items: [
        {
          kind: 'message',
          message: {
            id: 'authoritative-message',
            role: 'assistant',
            text: 'Fresh snapshot',
            timestamp: 30,
          },
        },
      ],
      dialogs: [],
    },
  });

  assert.deepEqual(state?.items.map((item) => item.kind === 'message' && item.message.id), [
    'authoritative-message',
  ]);
  assert.deepEqual(state?.dialogs, []);
});

test('does not invent a tool card when its start event was missed', () => {
  let state = sessionReducer(undefined, { type: 'snapshot', snapshot });
  state = sessionReducer(state, {
    type: 'tool.completed',
    payload: {
      toolCallId: 'missing-tool',
      name: 'read',
      title: 'Read file',
      summary: '',
      status: 'failed',
    },
  });

  assert.equal(state?.items.length, 1);
});
