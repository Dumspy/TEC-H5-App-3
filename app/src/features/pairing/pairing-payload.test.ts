import assert from 'node:assert/strict';
import test from 'node:test';

import { parsePairingPayload } from './pairing-payload';

const token = 'A'.repeat(43);

function pairingValue(endpoint = 'ws://192.168.1.25:43210') {
  const query = new URLSearchParams({
    v: '1',
    endpoint,
    token,
    session: '019fc6f8-d3a2-78a4-8605-e8f990ecbf1f',
  });
  return `pi-companion://pair?${query.toString()}`;
}

test('parses a valid private-LAN pairing payload', () => {
  assert.deepEqual(parsePairingPayload(pairingValue()), {
    endpoint: 'ws://192.168.1.25:43210/',
    token,
    sessionId: '019fc6f8-d3a2-78a4-8605-e8f990ecbf1f',
  });
});

test('accepts Tailscale CGNAT addresses', () => {
  assert.equal(
    parsePairingPayload(pairingValue('ws://100.100.20.30:3210')).endpoint,
    'ws://100.100.20.30:3210/',
  );
});

test('rejects public, secure, and malformed pairing endpoints', () => {
  assert.throws(() => parsePairingPayload(pairingValue('ws://8.8.8.8:3210')), /private LAN or Tailscale/);
  assert.throws(() => parsePairingPayload(pairingValue('wss://192.168.1.2:3210')), /private LAN or Tailscale/);
  assert.throws(
    () => parsePairingPayload(pairingValue().replace(token, 'short')),
    /pairing token is invalid/,
  );
});
