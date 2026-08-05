import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import type { DialogOpenedPayload } from "./protocol.js";
import {
  MAX_LIVE_MESSAGE_TEXT_BYTES,
  extractVisibleText,
  truncateUtf8,
} from "./live-session.js";
import {
  projectToolCall,
  type ProjectedToolPayload,
  type ToolStatus,
} from "./tool-projector.js";

export const MAX_SNAPSHOT_ITEMS = 100;
export const MAX_SNAPSHOT_TEXT_BYTES = 256 * 1024;

export interface ProjectedMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: number;
}

export type ProjectedSnapshotItem =
  | { kind: "message"; message: ProjectedMessage }
  | { kind: "tool"; tool: ProjectedToolPayload };

export interface SessionSnapshotPayload {
  session: {
    id: string;
    name?: string;
    host: string;
  };
  runState: "idle" | "running" | "waiting-for-input";
  items: ProjectedSnapshotItem[];
  dialogs: DialogOpenedPayload[];
  truncated: boolean;
}

export function createSessionSnapshot(
  ctx: ExtensionContext,
  options: { sessionName?: string; host: string; dialogs?: DialogOpenedPayload[] },
): SessionSnapshotPayload {
  const branch = ctx.sessionManager.getBranch();
  const toolStatuses = new Map<string, ToolStatus>();

  for (const entry of branch) {
    if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
    toolStatuses.set(entry.message.toolCallId, entry.message.isError ? "failed" : "succeeded");
  }

  const projected = branch.flatMap((entry): ProjectedSnapshotItem[] => {
    if (entry.type !== "message") return [];
    const message = entry.message;
    if (message.role !== "user" && message.role !== "assistant") return [];

    const items: ProjectedSnapshotItem[] = [];
    const text = extractVisibleText(message.content);
    if (text) {
      items.push({
        kind: "message",
        message: {
          id: entry.id,
          role: message.role,
          text,
          timestamp: message.timestamp,
        },
      });
    }

    if (message.role === "assistant" && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!isStoredToolCall(block)) continue;
        const tool = projectToolCall(
          block.id,
          block.name,
          block.arguments,
          ctx.cwd,
          toolStatuses.get(block.id) ?? "running",
        );
        if (tool) items.push({ kind: "tool", tool });
      }
    }

    return items;
  });

  const newest = projected.slice(-MAX_SNAPSHOT_ITEMS);
  const items: ProjectedSnapshotItem[] = [];
  let remainingBytes = MAX_SNAPSHOT_TEXT_BYTES;
  let truncated = newest.length !== projected.length;

  for (let index = newest.length - 1; index >= 0; index -= 1) {
    const item = newest[index];
    if (item.kind === "tool") {
      const bytes = toolTextBytes(item.tool);
      if (bytes > remainingBytes) {
        truncated = true;
        break;
      }
      items.unshift(item);
      remainingBytes -= bytes;
      continue;
    }

    const allowedBytes = Math.min(remainingBytes, MAX_LIVE_MESSAGE_TEXT_BYTES);
    if (allowedBytes <= 0) {
      truncated = true;
      break;
    }

    const bytes = Buffer.byteLength(item.message.text, "utf8");
    const text =
      bytes <= allowedBytes
        ? item.message.text
        : truncateUtf8(item.message.text, allowedBytes);
    if (text !== item.message.text) truncated = true;
    if (!text) break;

    items.unshift({
      kind: "message",
      message: { ...item.message, text },
    });
    remainingBytes -= Buffer.byteLength(text, "utf8");
  }

  return {
    session: {
      id: ctx.sessionManager.getSessionId(),
      ...(options.sessionName ? { name: normalizeDisplayText(options.sessionName, 120) } : {}),
      host: normalizeDisplayText(options.host, 120),
    },
    runState: options.dialogs?.length ? "waiting-for-input" : ctx.isIdle() ? "idle" : "running",
    items,
    dialogs: options.dialogs ?? [],
    truncated,
  };
}

function toolTextBytes(tool: ProjectedToolPayload): number {
  return Buffer.byteLength(
    `${tool.toolCallId}${tool.name}${tool.title}${tool.summary}${tool.detail ?? ""}`,
    "utf8",
  );
}

function isStoredToolCall(
  value: unknown,
): value is { type: "toolCall"; id: string; name: string; arguments: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "toolCall" &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { name?: unknown }).name === "string" &&
    "arguments" in value
  );
}

function normalizeDisplayText(value: string, maxLength: number): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLength);
}
