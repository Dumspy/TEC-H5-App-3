import assert from "node:assert/strict";
import test from "node:test";

import type {
  ToolExecutionEndEvent,
  ToolExecutionStartEvent,
} from "@earendil-works/pi-coding-agent";

import {
  MAX_TOOL_DETAIL_BYTES,
  MAX_TOOL_SUMMARY_BYTES,
  ToolProjector,
  type ToolSessionEvent,
} from "./tool-projector.js";

const cwd = "/workspace/project";

function start(toolCallId: string, toolName: string, args: unknown): ToolExecutionStartEvent {
  return { type: "tool_execution_start", toolCallId, toolName, args };
}

function end(toolCallId: string, toolName: string, result: unknown, isError = false): ToolExecutionEndEvent {
  return { type: "tool_execution_end", toolCallId, toolName, result, isError };
}

test("projects allowlisted summaries for every built-in tool", () => {
  const events: ToolSessionEvent[] = [];
  const projector = new ToolProjector((event) => events.push(event));

  projector.onToolExecutionStart(
    start("read-1", "read", {
      path: "/workspace/project/src/app.ts",
      offset: 5,
      limit: 3,
      content: "private file contents",
    }),
    cwd,
  );
  projector.onToolExecutionStart(
    start("write-1", "write", {
      path: "src/new.ts",
      content: "private written contents",
    }),
    cwd,
  );
  projector.onToolExecutionStart(
    start("edit-1", "edit", {
      path: "src/app.ts",
      edits: [
        { oldText: "private old text", newText: "private new text" },
        { oldText: "another secret", newText: "replacement secret" },
      ],
    }),
    cwd,
  );
  projector.onToolExecutionStart(
    start("bash-1", "bash", {
      command: "pnpm\u0000 test\n--filter companion",
      timeout: 10_000,
      stdout: "private command output",
    }),
    cwd,
  );
  projector.onToolExecutionStart(
    start("grep-1", "grep", {
      pattern: "TODO",
      path: "src",
      glob: "*.ts",
      matches: "private grep results",
    }),
    cwd,
  );
  projector.onToolExecutionStart(
    start("find-1", "find", {
      pattern: "*.test.ts",
      path: "src",
      results: "private find results",
    }),
    cwd,
  );
  projector.onToolExecutionStart(
    start("ls-1", "ls", {
      path: "src",
      entries: "private directory listing",
    }),
    cwd,
  );

  assert.deepEqual(
    events.map((event) => event.payload),
    [
      {
        toolCallId: "read-1",
        name: "read",
        title: "Read file",
        summary: "src/app.ts · lines 5-7",
        detail: "/workspace/project/src/app.ts",
        status: "running",
      },
      {
        toolCallId: "write-1",
        name: "write",
        title: "Write file",
        summary: "src/new.ts",
        detail: "/workspace/project/src/new.ts",
        status: "running",
      },
      {
        toolCallId: "edit-1",
        name: "edit",
        title: "Edit file",
        summary: "src/app.ts · 2 edits",
        detail: "/workspace/project/src/app.ts",
        status: "running",
      },
      {
        toolCallId: "bash-1",
        name: "bash",
        title: "Run command",
        summary: "pnpm test --filter companion",
        detail: "pnpm test --filter companion",
        status: "running",
      },
      {
        toolCallId: "grep-1",
        name: "grep",
        title: "Search files",
        summary: "TODO · src",
        detail: "/workspace/project/src",
        status: "running",
      },
      {
        toolCallId: "find-1",
        name: "find",
        title: "Find files",
        summary: "*.test.ts · src",
        detail: "/workspace/project/src",
        status: "running",
      },
      {
        toolCallId: "ls-1",
        name: "ls",
        title: "List directory",
        summary: "src",
        detail: "/workspace/project/src",
        status: "running",
      },
    ],
  );

  for (const [toolCallId, toolName] of [
    ["read-1", "read"],
    ["write-1", "write"],
    ["edit-1", "edit"],
    ["bash-1", "bash"],
    ["grep-1", "grep"],
    ["find-1", "find"],
    ["ls-1", "ls"],
  ] as const) {
    projector.onToolExecutionEnd(
      end(toolCallId, toolName, { content: `private ${toolName} result` }),
    );
  }
  assert.equal(events.filter((event) => event.type === "tool.completed").length, 7);

  const serialized = JSON.stringify(events);
  for (const secret of [
    "private file contents",
    "private written contents",
    "private old text",
    "private new text",
    "another secret",
    "replacement secret",
    "private command output",
    "private grep results",
    "private find results",
    "private directory listing",
    "private read result",
    "private write result",
    "private edit result",
    "private bash result",
    "private grep result",
    "private find result",
    "private ls result",
  ]) {
    assert.equal(serialized.includes(secret), false, `leaked ${secret}`);
  }
});

test("transmits bounded external paths but no unknown-tool arguments or any results", () => {
  const events: ToolSessionEvent[] = [];
  const projector = new ToolProjector((event) => events.push(event));

  projector.onToolExecutionStart(
    start("outside-1", "read", { path: "/private/secret.txt" }),
    cwd,
  );
  projector.onToolExecutionEnd(
    end("outside-1", "read", { content: [{ type: "text", text: "secret file output" }] }),
  );
  projector.onToolExecutionStart(
    start("custom-1", "deploy_secret", {
      token: "provider-credential",
      payload: "private custom payload",
    }),
    cwd,
  );
  projector.onToolExecutionEnd(
    end(
      "custom-1",
      "deploy_secret",
      { content: [{ type: "text", text: "private custom result" }] },
      true,
    ),
  );

  assert.deepEqual(events, [
    {
      type: "tool.started",
      payload: {
        toolCallId: "outside-1",
        name: "read",
        title: "Read file",
        summary: "secret.txt",
        detail: "/private/secret.txt",
        status: "running",
      },
    },
    {
      type: "tool.completed",
      payload: {
        toolCallId: "outside-1",
        name: "read",
        title: "Read file",
        summary: "secret.txt",
        detail: "/private/secret.txt",
        status: "succeeded",
      },
    },
    {
      type: "tool.started",
      payload: {
        toolCallId: "custom-1",
        name: "deploy_secret",
        title: "deploy_secret",
        summary: "",
        status: "running",
      },
    },
    {
      type: "tool.completed",
      payload: {
        toolCallId: "custom-1",
        name: "deploy_secret",
        title: "deploy_secret",
        summary: "",
        status: "failed",
      },
    },
  ]);

  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes("/private/secret.txt"), true);
  for (const secret of [
    "secret file output",
    "provider-credential",
    "private custom payload",
    "private custom result",
  ]) {
    assert.equal(serialized.includes(secret), false, `leaked ${secret}`);
  }
});

test("correlates parallel completions and independently caps command summary and detail", () => {
  const events: ToolSessionEvent[] = [];
  const projector = new ToolProjector((event) => events.push(event));
  const oversizedCommand = "é".repeat(MAX_TOOL_DETAIL_BYTES);

  projector.onToolExecutionStart(start("bash-a", "bash", { command: oversizedCommand }), cwd);
  projector.onToolExecutionStart(start("read-b", "read", { path: "README.md" }), cwd);
  projector.onToolExecutionEnd(end("read-b", "read", { private: "result-b" }, true));
  projector.onToolExecutionEnd(end("bash-a", "bash", { private: "result-a" }));

  assert.equal(Buffer.byteLength(events[0].payload.summary, "utf8"), MAX_TOOL_SUMMARY_BYTES);
  assert.equal(Buffer.byteLength(events[0].payload.detail ?? "", "utf8"), MAX_TOOL_DETAIL_BYTES);
  assert.equal(events[0].payload.detail?.startsWith(events[0].payload.summary), true);
  assert.deepEqual(events.slice(2).map((event) => event.payload), [
    {
      toolCallId: "read-b",
      name: "read",
      title: "Read file",
      summary: "README.md",
      detail: "/workspace/project/README.md",
      status: "failed",
    },
    {
      toolCallId: "bash-a",
      name: "bash",
      title: "Run command",
      summary: "é".repeat(MAX_TOOL_SUMMARY_BYTES / 2),
      detail: "é".repeat(MAX_TOOL_DETAIL_BYTES / 2),
      status: "succeeded",
    },
  ]);
  assert.equal(JSON.stringify(events).includes("result-a"), false);
  assert.equal(JSON.stringify(events).includes("result-b"), false);
});
