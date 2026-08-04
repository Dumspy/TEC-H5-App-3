import { randomUUID } from "node:crypto";

import type {
  MessageEndEvent,
  MessageStartEvent,
  MessageUpdateEvent,
} from "@earendil-works/pi-coding-agent";

export const MAX_LIVE_MESSAGE_TEXT_BYTES = 64 * 1024;

export type LiveMessageRole = "user" | "assistant";
export type MessageCompletionStatus = "completed" | "aborted" | "failed";

export interface MessageStartedPayload {
  message: {
    id: string;
    role: LiveMessageRole;
    text: string;
    timestamp: number;
  };
}

export interface MessageDeltaPayload {
  messageId: string;
  delta: string;
  timestamp: number;
}

export interface MessageCompletedPayload {
  messageId: string;
  text: string;
  status: MessageCompletionStatus;
}

export type LiveSessionEvent =
  | { type: "message.started"; payload: MessageStartedPayload }
  | { type: "message.delta"; payload: MessageDeltaPayload }
  | { type: "message.completed"; payload: MessageCompletedPayload };

type EmitLiveEvent = (event: LiveSessionEvent) => void;

interface ActiveMessage {
  id: string;
  timestamp: number;
  text: string;
}

/**
 * Converts Pi message lifecycle events into the allowlisted mobile projection.
 * It deliberately keeps only visible user/assistant text and never forwards a raw Pi event.
 */
export class LiveSessionProjector {
  private activeUser?: ActiveMessage;
  private activeAssistant?: ActiveMessage;

  constructor(
    private readonly emit: EmitLiveEvent,
    private readonly createId: () => string = randomUUID,
  ) {}

  onMessageStart(event: MessageStartEvent): void {
    const message = event.message;
    if (message.role !== "user" && message.role !== "assistant") return;

    const text = truncateUtf8(extractVisibleText(message.content), MAX_LIVE_MESSAGE_TEXT_BYTES);
    if (message.role === "user" && !text) return;

    const active = {
      id: this.createId(),
      timestamp: message.timestamp,
      text,
    };
    this.setActive(message.role, active);
    this.emit({
      type: "message.started",
      payload: {
        message: {
          id: active.id,
          role: message.role,
          text,
          timestamp: message.timestamp,
        },
      },
    });
  }

  onMessageUpdate(event: MessageUpdateEvent): void {
    if (event.message.role !== "assistant") return;
    if (event.assistantMessageEvent.type !== "text_delta") return;

    let active = this.activeAssistant;
    if (!active) {
      active = {
        id: this.createId(),
        timestamp: event.message.timestamp,
        text: "",
      };
      this.activeAssistant = active;
      this.emit({
        type: "message.started",
        payload: {
          message: {
            id: active.id,
            role: "assistant",
            text: "",
            timestamp: active.timestamp,
          },
        },
      });
    }

    const partialText = truncateUtf8(
      extractVisibleText(event.assistantMessageEvent.partial.content),
      MAX_LIVE_MESSAGE_TEXT_BYTES,
    );
    const remainingBytes =
      MAX_LIVE_MESSAGE_TEXT_BYTES - Buffer.byteLength(active.text, "utf8");
    const candidateDelta = partialText.startsWith(active.text)
      ? partialText.slice(active.text.length)
      : event.assistantMessageEvent.delta;
    const delta = truncateUtf8(candidateDelta, remainingBytes);
    if (!delta) return;

    active.text += delta;
    this.emit({
      type: "message.delta",
      payload: {
        messageId: active.id,
        delta,
        timestamp: active.timestamp,
      },
    });
  }

  onMessageEnd(event: MessageEndEvent): void {
    const message = event.message;
    if (message.role !== "user" && message.role !== "assistant") return;

    let active = this.getActive(message.role);
    const text = truncateUtf8(extractVisibleText(message.content), MAX_LIVE_MESSAGE_TEXT_BYTES);
    if (!active) {
      if (!text) return;
      active = {
        id: this.createId(),
        timestamp: message.timestamp,
        text,
      };
      this.emit({
        type: "message.started",
        payload: {
          message: {
            id: active.id,
            role: message.role,
            text,
            timestamp: message.timestamp,
          },
        },
      });
    }

    this.emit({
      type: "message.completed",
      payload: {
        messageId: active.id,
        text,
        status: completionStatus(message),
      },
    });
    this.setActive(message.role, undefined);
  }

  reset(): void {
    this.activeUser = undefined;
    this.activeAssistant = undefined;
  }

  private getActive(role: LiveMessageRole): ActiveMessage | undefined {
    return role === "user" ? this.activeUser : this.activeAssistant;
  }

  private setActive(role: LiveMessageRole, active: ActiveMessage | undefined): void {
    if (role === "user") this.activeUser = active;
    else this.activeAssistant = active;
  }
}

export function extractVisibleText(content: unknown): string {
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

export function truncateUtf8(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  if (maxBytes <= 0) return "";

  let end = Math.min(maxBytes, bytes.length);
  while (end > 0 && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}

function completionStatus(message: MessageEndEvent["message"]): MessageCompletionStatus {
  if (message.role !== "assistant") return "completed";
  if (message.stopReason === "aborted") return "aborted";
  if (message.stopReason === "error") return "failed";
  return "completed";
}
