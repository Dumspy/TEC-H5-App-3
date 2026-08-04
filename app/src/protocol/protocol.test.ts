import assert from 'node:assert/strict';
import test from 'node:test';

import { parseServerMessage, PROTOCOL_VERSION } from './protocol';

function envelope(type: string, payload: unknown): string {
  return JSON.stringify({
    v: PROTOCOL_VERSION,
    id: 'host-1',
    type,
    timestamp: 100,
    payload,
  });
}

test('parses slice 2 session and message events', () => {
  const messages = [
    parseServerMessage(envelope('session.state', { runState: 'running' })),
    parseServerMessage(
      envelope('message.started', {
        message: { id: 'message-1', role: 'assistant', text: '', timestamp: 101 },
      }),
    ),
    parseServerMessage(
      envelope('message.delta', { messageId: 'message-1', delta: 'Hello', timestamp: 101 }),
    ),
    parseServerMessage(
      envelope('message.completed', {
        messageId: 'message-1',
        text: 'Hello',
        status: 'completed',
      }),
    ),
  ];

  assert.deepEqual(
    messages.map((message) => message.type),
    ['session.state', 'message.started', 'message.delta', 'message.completed'],
  );
});

test('rejects malformed streaming payloads', () => {
  assert.throws(
    () => parseServerMessage(envelope('message.delta', { messageId: 'message-1', delta: '' })),
    /invalid message delta/,
  );
  assert.throws(
    () =>
      parseServerMessage(
        envelope('message.completed', {
          messageId: 'message-1',
          text: 'Done',
          status: 'pending',
        }),
      ),
    /invalid message completion/,
  );
  assert.throws(
    () => parseServerMessage(envelope('session.state', { runState: 'thinking' })),
    /invalid session state/,
  );
});
