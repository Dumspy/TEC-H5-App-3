import { randomBytes, timingSafeEqual } from "node:crypto";
import { networkInterfaces } from "node:os";

import { PROTOCOL_VERSION } from "./protocol.js";

export type NetworkKind = "LAN" | "Tailscale";

export interface NetworkCandidate {
  interfaceName: string;
  address: string;
  kind: NetworkKind;
  label: string;
}

export function findReachableNetworkCandidates(): NetworkCandidate[] {
  const candidates = new Map<string, NetworkCandidate>();

  for (const [interfaceName, addresses] of Object.entries(networkInterfaces())) {
    for (const entry of addresses ?? []) {
      if (entry.internal || !isIpv4Family(entry.family)) continue;

      const kind = classifyReachableIpv4(entry.address);
      if (!kind || candidates.has(entry.address)) continue;

      candidates.set(entry.address, {
        interfaceName,
        address: entry.address,
        kind,
        label: `${kind} · ${interfaceName} · ${entry.address}`,
      });
    }
  }

  return [...candidates.values()].sort(
    (left, right) =>
      kindRank(left.kind) - kindRank(right.kind) ||
      left.interfaceName.localeCompare(right.interfaceName) ||
      left.address.localeCompare(right.address),
  );
}

export function classifyReachableIpv4(address: string): NetworkKind | undefined {
  const octets = parseIpv4(address);
  if (!octets) return undefined;

  const [first, second] = octets;
  if (first === 100 && second >= 64 && second <= 127) return "Tailscale";
  if (first === 10) return "LAN";
  if (first === 172 && second >= 16 && second <= 31) return "LAN";
  if (first === 192 && second === 168) return "LAN";

  return undefined;
}

export function generatePairingToken(): string {
  return randomBytes(32).toString("base64url");
}

export function tokensMatch(expected: string, received: string): boolean {
  const expectedBytes = Buffer.from(expected, "utf8");
  const receivedBytes = Buffer.from(received, "utf8");

  if (expectedBytes.length !== receivedBytes.length) return false;
  return timingSafeEqual(expectedBytes, receivedBytes);
}

export function buildPairingUri(options: {
  endpoint: string;
  token: string;
  sessionId: string;
}): string {
  const query = new URLSearchParams({
    v: String(PROTOCOL_VERSION),
    endpoint: options.endpoint,
    token: options.token,
    session: options.sessionId,
  });
  return `pi-companion://pair?${query.toString()}`;
}

function parseIpv4(address: string): [number, number, number, number] | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) return undefined;

  const octets = parts.map((part) => Number(part));
  if (
    octets.some(
      (octet, index) =>
        !Number.isInteger(octet) || octet < 0 || octet > 255 || String(octet) !== parts[index],
    )
  ) {
    return undefined;
  }

  return octets as [number, number, number, number];
}

function isIpv4Family(family: string | number): boolean {
  return family === "IPv4" || family === 4;
}

function kindRank(kind: NetworkKind): number {
  return kind === "Tailscale" ? 0 : 1;
}
