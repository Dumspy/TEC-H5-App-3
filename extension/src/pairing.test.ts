import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPairingUri,
  classifyReachableIpv4,
  generatePairingToken,
  tokensMatch,
} from "./pairing.js";

 test("classifies private LAN and Tailscale addresses", () => {
  assert.equal(classifyReachableIpv4("192.168.1.20"), "LAN");
  assert.equal(classifyReachableIpv4("172.31.10.2"), "LAN");
  assert.equal(classifyReachableIpv4("10.0.0.4"), "LAN");
  assert.equal(classifyReachableIpv4("100.64.0.1"), "Tailscale");
  assert.equal(classifyReachableIpv4("100.127.255.254"), "Tailscale");
  assert.equal(classifyReachableIpv4("8.8.8.8"), undefined);
  assert.equal(classifyReachableIpv4("127.0.0.1"), undefined);
  assert.equal(classifyReachableIpv4("192.168.01.2"), undefined);
});

test("generates and compares 32-byte base64url tokens", () => {
  const token = generatePairingToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(tokensMatch(token, token), true);
  assert.equal(tokensMatch(token, `${token.slice(0, -1)}x`), false);
  assert.equal(tokensMatch(token, "short"), false);
});

test("builds the canonical pairing URI", () => {
  const token = "A".repeat(43);
  const value = buildPairingUri({
    endpoint: "ws://192.168.1.2:4567",
    token,
    sessionId: "session-id",
  });
  const parsed = new URL(value);

  assert.equal(parsed.protocol, "pi-companion:");
  assert.equal(parsed.hostname, "pair");
  assert.equal(parsed.searchParams.get("v"), "1");
  assert.equal(parsed.searchParams.get("endpoint"), "ws://192.168.1.2:4567");
  assert.equal(parsed.searchParams.get("token"), token);
  assert.equal(parsed.searchParams.get("session"), "session-id");
});
