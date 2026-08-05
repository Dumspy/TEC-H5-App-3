import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createAbortCommand,
  createCommentCommand,
  createDialogResponse,
  createPing,
  MAX_COMMENT_TEXT_BYTES,
  MAX_TOOL_DETAIL_LENGTH,
  parseServerMessage,
  PROTOCOL_VERSION,
} from './protocol';

function envelope(type: string, payload: unknown): string {
  return JSON.stringify({
    v: PROTOCOL_VERSION,
    id: 'host-1',
    type,
    timestamp: 100,
    payload,
  });
}

test('parses session, message, and compact tool events', () => {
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
    parseServerMessage(
      envelope('tool.started', {
        toolCallId: 'tool-1',
        name: 'read',
        title: 'Read file',
        summary: 'secret.txt',
        detail: '/Users/example/Documents/private/secret.txt',
        status: 'running',
      }),
    ),
    parseServerMessage(
      envelope('tool.completed', {
        toolCallId: 'tool-1',
        name: 'read',
        title: 'Read file',
        summary: 'pnpm test',
        detail: 'pnpm test --filter companion --reporter verbose',
        status: 'succeeded',
      }),
    ),
    parseServerMessage(
      envelope('dialog.opened', {
        dialogId: 'dialog-1',
        kind: 'select',
        title: 'Permission required',
        options: [
          { label: 'Yes', value: 'Yes' },
          { label: 'No', value: 'No' },
        ],
      }),
    ),
    parseServerMessage(envelope('dialog.resolved', { dialogId: 'dialog-1' })),
  ];

  assert.equal(
    messages[4].type === 'tool.started' ? messages[4].payload.detail : undefined,
    '/Users/example/Documents/private/secret.txt',
  );
  assert.deepEqual(
    messages.map((message) => message.type),
    [
      'session.state',
      'message.started',
      'message.delta',
      'message.completed',
      'tool.started',
      'tool.completed',
      'dialog.opened',
      'dialog.resolved',
    ],
  );
});

test('creates a heartbeat and parses its correlated response shape', () => {
  const heartbeat = createPing();
  const response = parseServerMessage(envelope('pong', {}));

  assert.equal(heartbeat.type, 'ping');
  assert.deepEqual(heartbeat.payload, {});
  assert.equal(response.type, 'pong');
  assert.deepEqual(response.payload, {});
  assert.throws(
    () => parseServerMessage(envelope('pong', { session: 'private' })),
    /invalid heartbeat response/,
  );
});

test('creates bounded interaction commands and parses acknowledgements', () => {
  const comment = createCommentCommand('Please focus on tests', 'auto');
  const abort = createAbortCommand();
  const dialogResponse = createDialogResponse('dialog-1', '');
  const acknowledgement = parseServerMessage(
    envelope('command.ack', {
      commandType: 'comment.send',
      status: 'accepted',
      message: 'Steering comment queued.',
    }),
  );

  assert.equal(comment.type, 'comment.send');
  assert.deepEqual(comment.payload, { text: 'Please focus on tests', mode: 'auto' });
  assert.equal(abort.type, 'run.abort');
  assert.deepEqual(abort.payload, {});
  assert.equal(dialogResponse.type, 'dialog.respond');
  assert.deepEqual(dialogResponse.payload, { dialogId: 'dialog-1', value: '' });
  assert.equal(acknowledgement.type, 'command.ack');

  assert.throws(() => createCommentCommand('   ', 'auto'), /Enter a comment/);
  assert.throws(
    () => createCommentCommand('é'.repeat(MAX_COMMENT_TEXT_BYTES / 2 + 1), 'auto'),
    /8 KiB/,
  );
  assert.throws(
    () =>
      parseServerMessage(
        envelope('command.ack', { commandType: 'shell.exec', status: 'accepted' }),
      ),
    /invalid command acknowledgement/,
  );
});

test('parses ordered historical message and tool snapshot items', () => {
  const message = parseServerMessage(
    envelope('session.snapshot', {
      session: { id: 'session-1', host: 'test-host' },
      runState: 'idle',
      items: [
        {
          kind: 'message',
          message: { id: 'user-1', role: 'user', text: 'Question', timestamp: 10 },
        },
        {
          kind: 'tool',
          tool: {
            toolCallId: 'historical-tool',
            name: 'read',
            title: 'Read file',
            summary: 'secret.txt',
            detail: '/Users/example/Documents/private/secret.txt',
            status: 'succeeded',
          },
        },
      ],
      dialogs: [
        {
          dialogId: 'dialog-1',
          kind: 'input',
          title: 'What should I do instead?',
          placeholder: 'Leave empty to just block',
        },
      ],
      truncated: false,
    }),
  );

  assert.equal(message.type, 'session.snapshot');
  assert.deepEqual(
    message.type === 'session.snapshot'
      ? message.payload.items.map((item) => item.kind)
      : [],
    ['message', 'tool'],
  );
  assert.equal(
    message.type === 'session.snapshot' ? message.payload.dialogs[0]?.dialogId : undefined,
    'dialog-1',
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
  assert.throws(
    () =>
      parseServerMessage(
        envelope('dialog.opened', {
          dialogId: 'dialog-1',
          kind: 'select',
          title: 'Permission required',
          options: [{ label: 'Yes', value: 'Maybe' }],
          rawArguments: { command: 'private' },
        }),
      ),
    /invalid dialog request/,
  );
  assert.throws(
    () =>
      parseServerMessage(
        envelope('tool.started', {
          toolCallId: 'tool-1',
          name: 'bash',
          title: 'Run command',
          summary: 'private output should not be a protocol field',
          status: 'succeeded',
        }),
      ),
    /invalid tool start/,
  );
  assert.throws(
    () =>
      parseServerMessage(
        envelope('tool.completed', {
          toolCallId: 'tool-1',
          name: 'bash',
          title: 'Run command',
          summary: 'pnpm test',
          status: 'running',
        }),
      ),
    /invalid tool completion/,
  );
  assert.throws(
    () =>
      parseServerMessage(
        envelope('tool.completed', {
          toolCallId: 'tool-1',
          name: 'bash',
          title: 'Run command',
          summary: 'pnpm test',
          detail: 'pnpm test',
          status: 'failed',
          output: 'private command output',
        }),
      ),
    /invalid tool completion/,
  );
  assert.throws(
    () =>
      parseServerMessage(
        envelope('tool.started', {
          toolCallId: 'tool-1',
          name: 'bash',
          title: 'Run command',
          summary: 'echo',
          detail: 'é'.repeat(MAX_TOOL_DETAIL_LENGTH / 2 + 1),
          status: 'running',
        }),
      ),
    /invalid tool start/,
  );
});
