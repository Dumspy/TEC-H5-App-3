import assert from "node:assert/strict";
import test from "node:test";

import { buildPairingUri, generatePairingToken } from "./pairing.js";
import { renderTerminalQr } from "./terminal-qr.js";

test("renders a full pairing URI as a terminal QR code", async () => {
  const value = buildPairingUri({
    endpoint: "ws://192.168.178.123:65535",
    token: generatePairingToken(),
    sessionId: "019fc6f8-d3a2-78a4-8605-e8f990ecbf1f",
  });

  const lines = await renderTerminalQr(value);
  assert.ok(lines.length > 20);
  assert.ok(lines.every((line) => line.length > 0));
});
