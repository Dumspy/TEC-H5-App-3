import type { AppStateStatus } from 'react-native';

export const MAX_RECONNECT_ATTEMPTS = 6;
export const APP_BACKGROUNDED_CLOSE_REASON = 'App backgrounded; reconnect on return.';

const BASE_RECONNECT_DELAY_MS = 500;
const MAX_RECONNECT_DELAY_MS = 8_000;
const NON_RETRYABLE_CLOSE_CODES = new Set([
  1000,
  1001,
  1002,
  4401,
  4403,
  4406,
  4420,
  4429,
]);

export function reconnectDelayMs(attempt: number): number | undefined {
  if (!Number.isInteger(attempt) || attempt < 0 || attempt >= MAX_RECONNECT_ATTEMPTS) {
    return undefined;
  }
  return Math.min(BASE_RECONNECT_DELAY_MS * 2 ** attempt, MAX_RECONNECT_DELAY_MS);
}

export function isRetryableDisconnect(
  code: number,
  reason: string,
  protocolRejected: boolean,
): boolean {
  if (protocolRejected) return false;
  if (code === 1000 && reason === APP_BACKGROUNDED_CLOSE_REASON) return true;
  return !NON_RETRYABLE_CLOSE_CODES.has(code);
}

export function canReconnectInAppState(appState: AppStateStatus): boolean {
  return appState === 'active';
}
