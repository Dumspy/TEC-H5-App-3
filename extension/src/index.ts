import { hostname } from "node:os";

import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
  buildPairingUri,
  findReachableNetworkCandidates,
  generatePairingToken,
  type NetworkCandidate,
} from "./pairing.js";
import { executeInteractionCommand } from "./interaction.js";
import { LiveSessionProjector } from "./live-session.js";
import { PermissionDialogBridge } from "./permission-dialog-bridge.js";
import { createSessionSnapshot } from "./project-session.js";
import { CompanionServer } from "./server.js";
import { renderTerminalQr } from "./terminal-qr.js";
import { ToolProjector } from "./tool-projector.js";

const UI_KEY = "pi-companion";

interface CompanionRuntime {
  server: CompanionServer;
  candidate: NetworkCandidate;
  pairingValue: string;
  qrLines: string[];
  ctx: ExtensionContext;
}

export default function companionExtension(pi: ExtensionAPI) {
  let runtime: CompanionRuntime | undefined;
  const liveSession = new LiveSessionProjector((event) => {
    runtime?.server.publish(event.type, event.payload);
  });
  const tools = new ToolProjector((event) => {
    runtime?.server.publish(event.type, event.payload);
  });
  const dialogs = new PermissionDialogBridge(pi, {
    onOpened: (dialog) => {
      runtime?.server.publish("dialog.opened", dialog);
      publishCurrentRunState();
    },
    onResolved: (dialogId) => {
      runtime?.server.publish("dialog.resolved", { dialogId });
      publishCurrentRunState();
    },
  });

  pi.on("message_start", (event) => liveSession.onMessageStart(event));
  pi.on("message_update", (event) => liveSession.onMessageUpdate(event));
  pi.on("message_end", (event) => liveSession.onMessageEnd(event));
  pi.on("tool_execution_start", (event, ctx) => tools.onToolExecutionStart(event, ctx.cwd));
  pi.on("tool_execution_end", (event) => tools.onToolExecutionEnd(event));
  pi.on("agent_start", () => {
    runtime?.server.publish("session.state", {
      runState: dialogs.hasPendingDialogs()
        ? ("waiting-for-input" as const)
        : ("running" as const),
    });
  });
  pi.on("agent_settled", () => {
    publishCurrentRunState();
  });

  pi.registerCommand("companion", {
    description: "Pair Pi Companion, or stop sharing with /companion stop",
    handler: async (args, ctx) => {
      const action = args.trim();
      if (action === "stop") {
        if (!runtime) {
          ctx.ui.notify("Pi Companion is not running.", "info");
          return;
        }
        await stopCompanion(ctx, "Sharing stopped from Pi.");
        ctx.ui.notify("Pi Companion stopped.", "info");
        return;
      }

      if (action) {
        ctx.ui.notify("Usage: /companion or /companion stop", "warning");
        return;
      }

      if (runtime) {
        renderRuntime(runtime);
        ctx.ui.notify(
          runtime.server.isControllerConnected()
            ? "A Pi Companion controller is connected."
            : "Pi Companion is already waiting for a controller.",
          "info",
        );
        return;
      }

      if (ctx.mode !== "tui") {
        ctx.ui.notify("Run /companion in Pi's interactive terminal to display the pairing QR code.", "error");
        return;
      }

      const candidates = findReachableNetworkCandidates();
      if (candidates.length === 0) {
        ctx.ui.notify("No reachable private LAN or Tailscale IPv4 interface was found.", "error");
        return;
      }

      const candidate = await selectCandidate(candidates, ctx);
      if (!candidate) return;

      const token = generatePairingToken();
      const sessionId = ctx.sessionManager.getSessionId();
      let server: CompanionServer | undefined;

      try {
        server = await CompanionServer.start({
          host: candidate.address,
          token,
          sessionId,
          createSnapshot: () =>
            createSessionSnapshot(ctx, {
              sessionName: pi.getSessionName(),
              host: hostname(),
              dialogs: dialogs.getPendingDialogs(),
            }),
          onCommand: (command) =>
            command.type === "dialog.respond"
              ? dialogs.respond(command)
              : executeInteractionCommand(command, {
                  isIdle: () => ctx.isIdle(),
                  sendUserMessage: (text, options) => pi.sendUserMessage(text, options),
                  abort: () => ctx.abort(),
                }),
          onControllerConnected: () => {
            const current = runtime;
            if (current && current.server === server) renderRuntime(current);
          },
          onControllerDisconnected: () => {
            const current = runtime;
            if (current && current.server === server) renderRuntime(current);
          },
        });

        const endpoint = `ws://${candidate.address}:${server.port}`;
        const pairingValue = buildPairingUri({ endpoint, token, sessionId });
        const qrLines = await renderTerminalQr(pairingValue);

        runtime = {
          server,
          candidate,
          pairingValue,
          qrLines,
          ctx,
        };
        renderRuntime(runtime);
        ctx.ui.notify(
          `Pi Companion is listening on ${candidate.address}:${server.port}. Traffic is plaintext unless this is a Tailscale connection.`,
          "warning",
        );
      } catch (error) {
        await server?.stop("Pairing setup failed.");
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`Could not start Pi Companion: ${message}`, "error");
      }
    },
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    dialogs.dispose();
    await stopCompanion(ctx, "Pi session ended.");
  });

  function publishCurrentRunState(): void {
    if (!runtime) return;
    runtime.server.publish("session.state", {
      runState: dialogs.hasPendingDialogs()
        ? ("waiting-for-input" as const)
        : runtime.ctx.isIdle()
          ? ("idle" as const)
          : ("running" as const),
    });
  }

  async function stopCompanion(ctx: ExtensionContext, reason: string): Promise<void> {
    liveSession.reset();
    tools.reset();
    const current = runtime;
    runtime = undefined;
    clearUi(ctx);
    if (current && current.ctx !== ctx) clearUi(current.ctx);
    await current?.server.stop(reason);
  }
}

async function selectCandidate(
  candidates: NetworkCandidate[],
  ctx: ExtensionCommandContext,
): Promise<NetworkCandidate | undefined> {
  if (candidates.length === 1) return candidates[0];

  const selected = await ctx.ui.select(
    "Expose Pi Companion on which interface?",
    candidates.map((candidate) => candidate.label),
  );
  return candidates.find((candidate) => candidate.label === selected);
}

function renderRuntime(runtime: CompanionRuntime): void {
  if (runtime.server.isControllerConnected()) {
    runtime.ctx.ui.setStatus(UI_KEY, runtime.ctx.ui.theme.fg("success", "● Companion connected"));
    runtime.ctx.ui.setWidget(UI_KEY, [
      runtime.ctx.ui.theme.fg("success", "Pi Companion controller connected"),
      runtime.ctx.ui.theme.fg("dim", `${runtime.candidate.kind} · ${runtime.candidate.address}`),
      runtime.ctx.ui.theme.fg("dim", "Run /companion stop to end sharing."),
    ]);
    return;
  }

  runtime.ctx.ui.setStatus(UI_KEY, runtime.ctx.ui.theme.fg("warning", "● Companion pairing"));
  runtime.ctx.ui.setWidget(UI_KEY, (_tui, theme) => ({
    render(width) {
      const safeWidth = Math.max(1, width);
      const qrWidth = Math.max(...runtime.qrLines.map((line) => visibleWidth(line)));
      const lines = [
        truncateToWidth(theme.fg("accent", theme.bold("Pi Companion pairing")), safeWidth),
      ];

      if (qrWidth <= safeWidth) {
        lines.push(...runtime.qrLines);
      } else {
        lines.push(
          truncateToWidth(
            theme.fg("warning", `Terminal too narrow for QR (${qrWidth} columns required).`),
            safeWidth,
          ),
        );
      }

      lines.push(truncateToWidth(theme.fg("muted", "Manual pairing value:"), safeWidth));
      lines.push(...wrapPlainText(runtime.pairingValue, safeWidth));
      lines.push(
        truncateToWidth(
          theme.fg("warning", "Plaintext ws:// on raw LAN; prefer Tailscale on untrusted Wi-Fi."),
          safeWidth,
        ),
      );
      lines.push(
        truncateToWidth(theme.fg("dim", "Run /companion stop to end sharing."), safeWidth),
      );
      return lines;
    },
    invalidate() {},
  }));
}

function wrapPlainText(value: string, width: number): string[] {
  const lines: string[] = [];
  for (let offset = 0; offset < value.length; offset += width) {
    lines.push(value.slice(offset, offset + width));
  }
  return lines.length > 0 ? lines : [""];
}

function clearUi(ctx: ExtensionContext): void {
  ctx.ui.setStatus(UI_KEY, undefined);
  ctx.ui.setWidget(UI_KEY, undefined);
}
