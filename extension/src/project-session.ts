import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export const MAX_SNAPSHOT_MESSAGES = 100;
export const MAX_SNAPSHOT_TEXT_BYTES = 256 * 1024;
const MAX_MESSAGE_TEXT_BYTES = 64 * 1024;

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
    const allowedBytes = Math.min(remainingBytes, MAX_MESSAGE_TEXT_BYTES);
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

function extractVisibleText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .filter(
      (block): block is { type: "text"; text: string } =>
        typeof block === "object" &&
        block !== null &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string",
    )
    .map((block) => block.text)
    .join("");
}

function truncateUtf8(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  if (maxBytes <= 0) return "";

  let end = Math.min(maxBytes, bytes.length);
  while (end > 0 && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}

function normalizeDisplayText(value: string, maxLength: number): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLength);
}
