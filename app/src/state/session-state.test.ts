import assert from 'node:assert/strict';
import test from 'node:test';

import { sessionReducer } from './session-state';

const snapshot = {
  session: { id: 'session-1', host: 'test-host' },
  runState: 'idle' as const,
  messages: [
    { id: 'user-1', role: 'user' as const, text: 'Question', timestamp: 10 },
  ],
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
  assert.deepEqual(state?.messages, [
    { id: 'user-1', role: 'user', text: 'Question', timestamp: 10, status: 'completed' },
    {
      id: 'assistant-1',
      role: 'assistant',
      text: 'Hello world',
      timestamp: 20,
      status: 'completed',
    },
  ]);
});

test('uses a delta to recover a stream whose start event was missed', () => {
  let state = sessionReducer(undefined, { type: 'snapshot', snapshot });
  state = sessionReducer(state, {
    type: 'message.deltas',
    deltas: [{ messageId: 'assistant-2', delta: 'Recovered', timestamp: 30 }],
  });

  assert.deepEqual(state?.messages.at(-1), {
    id: 'assistant-2',
    role: 'assistant',
    text: 'Recovered',
    timestamp: 30,
    status: 'streaming',
  });
});
