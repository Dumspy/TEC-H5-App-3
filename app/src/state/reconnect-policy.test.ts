import assert from 'node:assert/strict';
import test from 'node:test';

import {
  APP_BACKGROUNDED_CLOSE_REASON,
  canReconnectInAppState,
  isRetryableDisconnect,
  MAX_RECONNECT_ATTEMPTS,
  reconnectDelayMs,
} from './reconnect-policy';

test('uses bounded exponential reconnect delays and eventually stops', () => {
  assert.deepEqual(
    Array.from({ length: MAX_RECONNECT_ATTEMPTS }, (_, attempt) => reconnectDelayMs(attempt)),
    [500, 1_000, 2_000, 4_000, 8_000, 8_000],
  );
  assert.equal(reconnectDelayMs(MAX_RECONNECT_ATTEMPTS), undefined);
  assert.equal(reconnectDelayMs(-1), undefined);
});

test('retries temporary failures but stops on terminal host and protocol closes', () => {
  assert.equal(isRetryableDisconnect(1006, '', false), true);
  assert.equal(isRetryableDisconnect(4410, 'Heartbeat timed out.', false), true);
  assert.equal(isRetryableDisconnect(1000, APP_BACKGROUNDED_CLOSE_REASON, false), true);

  for (const code of [1000, 1001, 1002, 4401, 4403, 4406, 4420, 4429]) {
    assert.equal(isRetryableDisconnect(code, 'terminal', false), false);
  }
  assert.equal(isRetryableDisconnect(1006, '', true), false);
});

test('reconnects only while the app is active', () => {
  assert.equal(canReconnectInAppState('active'), true);
  assert.equal(canReconnectInAppState('inactive'), false);
  assert.equal(canReconnectInAppState('background'), false);
  assert.equal(canReconnectInAppState('unknown'), false);
});
