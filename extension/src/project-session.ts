import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import {
  MAX_LIVE_MESSAGE_TEXT_BYTES,
  extractVisibleText,
  truncateUtf8,
} from "./live-session.js";

export const MAX_SNAPSHOT_MESSAGES = 100;
export const MAX_SNAPSHOT_TEXT_BYTES = 256 * 1024;

export interface ProjectedMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: number;
}

export interface SessionSnapshotPayload {
  session: {
    id: string;
    name?: string;
    host: string;
  };
  runState: "idle" | "running";
  messages: ProjectedMessage[];
  truncated: boolean;
}

export function createSessionSnapshot(
  ctx: ExtensionContext,
  options: { sessionName?: string; host: string },
): SessionSnapshotPayload {
  const projected = ctx.sessionManager
    .getBranch()
    .flatMap((entry): ProjectedMessage[] => {
      if (entry.type !== "message") return [];
      const message = entry.message;
      if (message.role !== "user" && message.role !== "assistant") return [];

      const text = extractVisibleText(message.content);
      if (!text) return [];

      return [
        {
          id: entry.id,
          role: message.role,
          text,
          timestamp: message.timestamp,
        },
      ];
    });

  const newest = projected.slice(-MAX_SNAPSHOT_MESSAGES);
  const messages: ProjectedMessage[] = [];
  let remainingBytes = MAX_SNAPSHOT_TEXT_BYTES;
  let truncated = newest.length !== projected.length;

  for (let index = newest.length - 1; index >= 0; index -= 1) {
    const message = newest[index];
    const allowedBytes = Math.min(remainingBytes, MAX_LIVE_MESSAGE_TEXT_BYTES);
    if (allowedBytes <= 0) {
      truncated = true;
      break;
    }

    const bytes = Buffer.byteLength(message.text, "utf8");
    const text = bytes <= allowedBytes ? message.text : truncateUtf8(message.text, allowedBytes);
    if (text !== message.text) truncated = true;
    if (!text) break;

    messages.unshift({ ...message, text });
    remainingBytes -= Buffer.byteLength(text, "utf8");
  }

  return {
    session: {
      id: ctx.sessionManager.getSessionId(),
      ...(options.sessionName ? { name: normalizeDisplayText(options.sessionName, 120) } : {}),
      host: normalizeDisplayText(options.host, 120),
    },
    runState: ctx.isIdle() ? "idle" : "running",
    messages,
    truncated,
  };
}

function normalizeDisplayText(value: string, maxLength: number): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLength);
}
