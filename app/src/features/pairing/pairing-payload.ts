import { PROTOCOL_VERSION } from '@/src/protocol/protocol';

export interface PairingDetails {
  endpoint: string;
  token: string;
  sessionId: string;
}

export function parsePairingPayload(rawValue: string): PairingDetails {
  const value = rawValue.trim();
  if (!value || value.length > 2_048) throw new Error('This pairing value is empty or too long.');

  let pairingUrl: URL;
  try {
    pairingUrl = new URL(value);
  } catch {
    throw new Error('This is not a valid Pi Companion pairing value.');
  }

  if (pairingUrl.protocol !== 'pi-companion:' || pairingUrl.hostname !== 'pair') {
    throw new Error('This QR code is not for Pi Companion.');
  }
  if (pairingUrl.searchParams.get('v') !== String(PROTOCOL_VERSION)) {
    throw new Error(`Protocol mismatch. This app supports Pi Companion protocol v${PROTOCOL_VERSION}.`);
  }

  const endpoint = pairingUrl.searchParams.get('endpoint');
  const token = pairingUrl.searchParams.get('token');
  const sessionId = pairingUrl.searchParams.get('session');
  if (!endpoint || !token || !sessionId) {
    throw new Error('The pairing value is missing required connection information.');
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new Error('The pairing token is invalid. Run /companion again in Pi.');
  }
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(sessionId)) {
    throw new Error('The pairing session identifier is invalid.');
  }

  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw new Error('The pairing WebSocket endpoint is invalid.');
  }

  if (
    endpointUrl.protocol !== 'ws:' ||
    endpointUrl.username ||
    endpointUrl.password ||
    !endpointUrl.port ||
    (endpointUrl.pathname !== '' && endpointUrl.pathname !== '/') ||
    endpointUrl.search ||
    endpointUrl.hash ||
    !isPrivateOrTailscaleIpv4(endpointUrl.hostname)
  ) {
    throw new Error('Pairing must use a private LAN or Tailscale ws:// IPv4 endpoint.');
  }

  const port = Number(endpointUrl.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('The pairing WebSocket port is invalid.');
  }

  return {
    endpoint: endpointUrl.toString(),
    token,
    sessionId,
  };
}

function isPrivateOrTailscaleIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;

  const octets = parts.map(Number);
  if (
    octets.some(
      (octet, index) =>
        !Number.isInteger(octet) || octet < 0 || octet > 255 || String(octet) !== parts[index],
    )
  ) {
    return false;
  }

  const [first, second] = octets;
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127)
  );
}
