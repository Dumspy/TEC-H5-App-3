import { basename, isAbsolute, relative, resolve, sep } from "node:path";

import type {
  ToolExecutionEndEvent,
  ToolExecutionStartEvent,
} from "@earendil-works/pi-coding-agent";

import { truncateUtf8 } from "./live-session.js";

export const MAX_TOOL_NAME_BYTES = 64;
export const MAX_TOOL_TITLE_BYTES = 80;
export const MAX_TOOL_SUMMARY_BYTES = 256;
export const MAX_TOOL_DETAIL_BYTES = 4 * 1024;

export type ToolStatus = "running" | "succeeded" | "failed";

export interface ProjectedToolPayload {
  toolCallId: string;
  name: string;
  title: string;
  summary: string;
  detail?: string;
  status: ToolStatus;
}

export interface ToolStartedPayload extends Omit<ProjectedToolPayload, "status"> {
  status: "running";
}

export interface ToolCompletedPayload extends Omit<ProjectedToolPayload, "status"> {
  status: "succeeded" | "failed";
}

export type ToolSessionEvent =
  | { type: "tool.started"; payload: ToolStartedPayload }
  | { type: "tool.completed"; payload: ToolCompletedPayload };

type EmitToolEvent = (event: ToolSessionEvent) => void;

type ActiveTool = Omit<ProjectedToolPayload, "status">;

interface ToolProjection {
  summary: string;
  detail?: string;
}

interface PathProjection {
  summary: string;
  detail: string;
}

const TOOL_TITLES: Readonly<Record<string, string>> = {
  read: "Read file",
  write: "Write file",
  edit: "Edit file",
  bash: "Run command",
  grep: "Search files",
  find: "Find files",
  ls: "List directory",
};

/**
 * Converts Pi tool lifecycle events into compact allowlisted cards.
 * Arguments are inspected only by known projectors and results are never inspected or forwarded.
 */
export class ToolProjector {
  private readonly active = new Map<string, ActiveTool>();

  constructor(private readonly emit: EmitToolEvent) {}

  onToolExecutionStart(event: ToolExecutionStartEvent, cwd: string): void {
    const projected = projectToolCall(
      event.toolCallId,
      event.toolName,
      event.args,
      cwd,
      "running",
    );
    if (!projected) return;

    const { status: _status, ...active } = projected;
    this.active.set(active.toolCallId, active);
    this.emit({
      type: "tool.started",
      payload: { ...active, status: "running" },
    });
  }

  onToolExecutionEnd(event: ToolExecutionEndEvent): void {
    const toolCallId = normalizeDisplayText(event.toolCallId, 128);
    if (!toolCallId) return;

    const active = this.active.get(toolCallId) ?? fallbackProjection(toolCallId, event.toolName);
    this.active.delete(toolCallId);
    this.emit({
      type: "tool.completed",
      payload: {
        ...active,
        status: event.isError ? "failed" : "succeeded",
      },
    });
  }

  reset(): void {
    this.active.clear();
  }
}

export function projectToolCall(
  rawToolCallId: string,
  rawName: string,
  args: unknown,
  cwd: string,
  status: ToolStatus,
): ProjectedToolPayload | undefined {
  const toolCallId = normalizeDisplayText(rawToolCallId, 128);
  if (!toolCallId) return undefined;

  const name = normalizeDisplayText(rawName, MAX_TOOL_NAME_BYTES) || "tool";
  const projection = projectTool(name, args, cwd);
  return {
    toolCallId,
    name,
    title: toolTitle(name),
    summary: projection.summary,
    ...(projection.detail ? { detail: projection.detail } : {}),
    status,
  };
}

function fallbackProjection(toolCallId: string, rawName: string): ActiveTool {
  const name = normalizeDisplayText(rawName, MAX_TOOL_NAME_BYTES) || "tool";
  return {
    toolCallId,
    name,
    title: toolTitle(name),
    summary: "",
  };
}

function toolTitle(name: string): string {
  return normalizeDisplayText(TOOL_TITLES[name] ?? name, MAX_TOOL_TITLE_BYTES);
}

function projectTool(name: string, args: unknown, cwd: string): ToolProjection {
  if (!isRecord(args)) return { summary: "" };

  let projection: ToolProjection;
  switch (name) {
    case "read":
      projection = readProjection(args, cwd);
      break;
    case "write":
      projection = pathToolProjection(args.path, cwd);
      break;
    case "edit":
      projection = editProjection(args, cwd);
      break;
    case "bash": {
      const command = stringValue(args.command);
      projection = { summary: command, detail: command };
      break;
    }
    case "grep":
    case "find":
      projection = queryProjection(args, cwd);
      break;
    case "ls":
      projection = pathToolProjection(args.path === undefined ? "." : args.path, cwd);
      break;
    default:
      return { summary: "" };
  }

  const summary = normalizeDisplayText(projection.summary, MAX_TOOL_SUMMARY_BYTES);
  const detail = projection.detail
    ? normalizeDisplayText(projection.detail, MAX_TOOL_DETAIL_BYTES)
    : "";
  return { summary, ...(detail ? { detail } : {}) };
}

function readProjection(args: Record<string, unknown>, cwd: string): ToolProjection {
  const path = projectPath(args.path, cwd);
  if (!path) return { summary: "" };

  const offset = positiveInteger(args.offset);
  const limit = positiveInteger(args.limit);
  let summary = path.summary;
  if (offset !== undefined || limit !== undefined) {
    const start = offset ?? 1;
    summary =
      limit === undefined
        ? `${path.summary} · from line ${start}`
        : `${path.summary} · lines ${start}-${start + limit - 1}`;
  }
  return { summary, detail: path.detail };
}

function editProjection(args: Record<string, unknown>, cwd: string): ToolProjection {
  const path = projectPath(args.path, cwd);
  if (!path) return { summary: "" };
  if (!Array.isArray(args.edits)) return path;

  const count = args.edits.length;
  return {
    summary: `${path.summary} · ${count} ${count === 1 ? "edit" : "edits"}`,
    detail: path.detail,
  };
}

function queryProjection(args: Record<string, unknown>, cwd: string): ToolProjection {
  const query = stringValue(args.pattern);
  const path = args.path === undefined ? undefined : projectPath(args.path, cwd);
  const summary = query && path ? `${query} · ${path.summary}` : query || path?.summary || "";
  return { summary, ...(path ? { detail: path.detail } : {}) };
}

function pathToolProjection(value: unknown, cwd: string): ToolProjection {
  return projectPath(value, cwd) ?? { summary: "" };
}

function projectPath(value: unknown, cwd: string): PathProjection | undefined {
  const rawPath = stringValue(value);
  if (!rawPath) return undefined;

  const absolutePath = resolve(cwd, rawPath);
  const projectRelative = relative(resolve(cwd), absolutePath);
  const outsideProject =
    projectRelative === ".." ||
    projectRelative.startsWith(`..${sep}`) ||
    isAbsolute(projectRelative);
  const summary = outsideProject
    ? basename(absolutePath) || absolutePath
    : projectRelative
      ? projectRelative.split(sep).join("/")
      : ".";

  return { summary, detail: absolutePath };
}

function normalizeDisplayText(value: string, maxBytes: number): string {
  const normalized = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return truncateUtf8(normalized, maxBytes);
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.floor(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
