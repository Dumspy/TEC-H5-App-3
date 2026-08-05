import type { AddressInfo } from "node:net";

import WebSocket, { WebSocketServer } from "ws";

import { tokensMatch } from "./pairing.js";
import {
  AUTHENTICATION_TIMEOUT_MS,
  CLIENT_RATE_WINDOW_MS,
  CLOSE_CODES,
  HEARTBEAT_TIMEOUT_MS,
  MAX_CLIENT_MESSAGES_PER_WINDOW,
  MAX_CLIENT_MESSAGE_BYTES,
  MAX_OUTBOUND_BUFFER_BYTES,
  MAX_PENDING_CONNECTIONS,
  PROTOCOL_VERSION,
  createEnvelope,
  parseClientMessage,
  type CommandAckPayload,
  type InteractionCommand,
} from "./protocol.js";
import type { SessionSnapshotPayload } from "./project-session.js";

interface CompanionServerOptions {
  host: string;
  token: string;
  sessionId: string;
  createSnapshot: () => SessionSnapshotPayload;
  onCommand: (command: InteractionCommand) => CommandAckPayload;
  onControllerConnected: () => void;
  onControllerDisconnected: () => void;
  heartbeatTimeoutMs?: number;
  maxClientMessagesPerWindow?: number;
  clientRateWindowMs?: number;
  maxOutboundBufferBytes?: number;
  maxPendingConnections?: number;
}

export class CompanionServer {
  readonly port: number;

  private readonly sockets = new Set<WebSocket>();
  private readonly authenticationTimers = new Map<WebSocket, NodeJS.Timeout>();
  private readonly processedCommandIds = new Set<string>();
  private controller?: WebSocket;
  private controllerHeartbeatTimer?: NodeJS.Timeout;
  private controllerTerminationTimer?: NodeJS.Timeout;
  private controllerRateWindowStartedAt = 0;
  private controllerRateWindowCount = 0;
  private controllerConnectedNotified = false;
  private stopping = false;

  private constructor(
    private readonly server: WebSocketServer,
    private readonly options: CompanionServerOptions,
    port: number,
  ) {
    this.port = port;
    server.on("connection", (socket) => this.handleConnection(socket));
  }

  static async start(options: CompanionServerOptions): Promise<CompanionServer> {
    const server = new WebSocketServer({
      host: options.host,
      port: 0,
      maxPayload: MAX_CLIENT_MESSAGE_BYTES,
      perMessageDeflate: false,
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
    });

    const address = server.address() as AddressInfo | null;
    if (!address) {
      server.close();
      throw new Error("WebSocket server did not report a listening address.");
    }

    return new CompanionServer(server, options, address.port);
  }

  isControllerConnected(): boolean {
    return this.controller?.readyState === WebSocket.OPEN;
  }

  publish<TType extends string, TPayload>(type: TType, payload: TPayload): void {
    if (!this.controller) return;
    this.send(this.controller, createEnvelope(type, payload));
  }

  async stop(reason: string): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;

    for (const timer of this.authenticationTimers.values()) clearTimeout(timer);
    this.authenticationTimers.clear();
    this.clearControllerHeartbeat();
    this.clearControllerTermination();

    for (const socket of this.server.clients) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close(1001, reason.slice(0, 123));
      }
    }

    await new Promise<void>((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        resolve();
      };
      const forceTimer = setTimeout(() => {
        for (const socket of this.server.clients) socket.terminate();
        finish();
      }, 500);
      forceTimer.unref();

      this.server.close(() => {
        clearTimeout(forceTimer);
        finish();
      });
    });

    this.sockets.clear();
    this.controller = undefined;
    this.controllerConnectedNotified = false;
    this.controllerRateWindowStartedAt = 0;
    this.controllerRateWindowCount = 0;
  }

  private handleConnection(socket: WebSocket): void {
    socket.on("error", () => undefined);

    if (this.stopping) {
      socket.close(1001, "Pi Companion is stopping.");
      return;
    }
    if (this.controller) {
      socket.close(CLOSE_CODES.controllerAlreadyConnected, "A controller is already connected.");
      return;
    }
    if (
      this.sockets.size >=
      (this.options.maxPendingConnections ?? MAX_PENDING_CONNECTIONS)
    ) {
      socket.close(CLOSE_CODES.rateLimited, "Too many pending connections.");
      return;
    }

    this.sockets.add(socket);
    socket.on("close", () => this.handleTrackedSocketClose(socket));

    const authenticationTimer = setTimeout(() => {
      this.authenticationTimers.delete(socket);
      socket.close(CLOSE_CODES.authenticationTimeout, "Authentication timed out.");
    }, AUTHENTICATION_TIMEOUT_MS);
    authenticationTimer.unref();
    this.authenticationTimers.set(socket, authenticationTimer);

    let authenticated = false;

    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, "Binary messages are not supported.");
        return;
      }
      if (authenticated && !this.consumeClientMessage()) {
        this.closeControllerWithGrace(socket, CLOSE_CODES.rateLimited, "Message rate limit exceeded.");
        return;
      }

      const parsed = parseClientMessage(data.toString("utf8"));
      if (!parsed.ok) {
        this.sendProtocolError(socket, parsed.error.code, parsed.error.message);
        if (!authenticated || parsed.error.code === "unsupported_version") {
          const closeCode =
            parsed.error.code === "unsupported_version"
              ? CLOSE_CODES.unsupportedVersion
              : CLOSE_CODES.authenticationFailed;
          socket.close(closeCode, parsed.error.message.slice(0, 123));
        }
        return;
      }

      if (!authenticated) {
        if (parsed.message.type !== "pair.request") {
          const message = "pair.request must be the first protocol message.";
          this.sendProtocolError(socket, "authentication_required", message);
          socket.close(CLOSE_CODES.authenticationFailed, message);
          return;
        }

        if (!tokensMatch(this.options.token, parsed.message.payload.token)) {
          this.sendProtocolError(socket, "authentication_failed", "Pairing token was rejected.");
          socket.close(CLOSE_CODES.authenticationFailed, "Pairing token was rejected.");
          return;
        }

        if (this.controller) {
          socket.close(CLOSE_CODES.controllerAlreadyConnected, "A controller is already connected.");
          return;
        }

        clearTimeout(authenticationTimer);
        this.authenticationTimers.delete(socket);
        authenticated = true;
        this.controller = socket;
        this.controllerRateWindowStartedAt = Date.now();
        this.controllerRateWindowCount = 0;
        this.processedCommandIds.clear();

        const acceptedSent = this.send(
          socket,
          createEnvelope("pair.accepted", {
            sessionId: this.options.sessionId,
            protocolVersion: PROTOCOL_VERSION,
          }),
        );
        const snapshotSent =
          acceptedSent &&
          this.send(socket, createEnvelope("session.snapshot", this.options.createSnapshot()));
        if (!snapshotSent) return;

        this.armControllerHeartbeat(socket);
        this.controllerConnectedNotified = true;
        this.options.onControllerConnected();
        return;
      }

      this.armControllerHeartbeat(socket);

      if (parsed.message.type === "pair.request") {
        this.sendProtocolError(socket, "unknown_type", "The controller is already paired.");
        return;
      }

      if (parsed.message.type === "ping") {
        this.send(socket, createEnvelope("pong", {}, parsed.message.id));
        return;
      }

      if (this.processedCommandIds.has(parsed.message.id)) {
        this.sendCommandAck(socket, parsed.message, {
          commandType: parsed.message.type,
          status: "rejected",
          message: "A command with this id was already handled.",
        });
        return;
      }
      this.rememberCommandId(parsed.message.id);

      let acknowledgement: CommandAckPayload;
      try {
        acknowledgement = this.options.onCommand(parsed.message);
      } catch {
        acknowledgement = {
          commandType: parsed.message.type,
          status: "rejected",
          message: "Pi could not apply this command.",
        };
      }
      this.sendCommandAck(socket, parsed.message, acknowledgement);
    });
  }

  private handleTrackedSocketClose(socket: WebSocket): void {
    const timer = this.authenticationTimers.get(socket);
    if (timer) clearTimeout(timer);
    this.authenticationTimers.delete(socket);
    this.sockets.delete(socket);

    if (this.controller === socket) {
      const notifyDisconnected = this.controllerConnectedNotified;
      this.clearControllerHeartbeat();
      this.clearControllerTermination();
      this.controller = undefined;
      this.controllerConnectedNotified = false;
      this.controllerRateWindowStartedAt = 0;
      this.controllerRateWindowCount = 0;
      this.processedCommandIds.clear();
      if (!this.stopping && notifyDisconnected) this.options.onControllerDisconnected();
    }
  }

  private armControllerHeartbeat(socket: WebSocket): void {
    this.clearControllerHeartbeat();
    this.controllerHeartbeatTimer = setTimeout(() => {
      this.controllerHeartbeatTimer = undefined;
      if (this.controller === socket && socket.readyState === WebSocket.OPEN) {
        this.closeControllerWithGrace(socket, CLOSE_CODES.heartbeatTimeout, "Heartbeat timed out.");
      }
    }, this.options.heartbeatTimeoutMs ?? HEARTBEAT_TIMEOUT_MS);
    this.controllerHeartbeatTimer.unref();
  }

  private consumeClientMessage(): boolean {
    const now = Date.now();
    const windowMs = this.options.clientRateWindowMs ?? CLIENT_RATE_WINDOW_MS;
    if (now - this.controllerRateWindowStartedAt >= windowMs) {
      this.controllerRateWindowStartedAt = now;
      this.controllerRateWindowCount = 0;
    }

    this.controllerRateWindowCount += 1;
    return (
      this.controllerRateWindowCount <=
      (this.options.maxClientMessagesPerWindow ?? MAX_CLIENT_MESSAGES_PER_WINDOW)
    );
  }

  private closeControllerWithGrace(socket: WebSocket, code: number, reason: string): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.close(code, reason.slice(0, 123));
    this.clearControllerTermination();
    this.controllerTerminationTimer = setTimeout(() => {
      this.controllerTerminationTimer = undefined;
      if (this.controller === socket && socket.readyState !== WebSocket.CLOSED) {
        socket.terminate();
      }
    }, 1_000);
    this.controllerTerminationTimer.unref();
  }

  private clearControllerHeartbeat(): void {
    if (!this.controllerHeartbeatTimer) return;
    clearTimeout(this.controllerHeartbeatTimer);
    this.controllerHeartbeatTimer = undefined;
  }

  private clearControllerTermination(): void {
    if (!this.controllerTerminationTimer) return;
    clearTimeout(this.controllerTerminationTimer);
    this.controllerTerminationTimer = undefined;
  }

  private sendCommandAck(
    socket: WebSocket,
    command: InteractionCommand,
    payload: CommandAckPayload,
  ): void {
    this.send(socket, createEnvelope("command.ack", payload, command.id));
  }

  private rememberCommandId(id: string): void {
    this.processedCommandIds.add(id);
    if (this.processedCommandIds.size <= 256) return;
    const oldest = this.processedCommandIds.values().next().value;
    if (oldest) this.processedCommandIds.delete(oldest);
  }

  private sendProtocolError(socket: WebSocket, code: string, message: string): void {
    this.send(
      socket,
      createEnvelope("protocol.error", {
        code,
        message,
        supportedVersion: PROTOCOL_VERSION,
      }),
    );
  }

  private send(socket: WebSocket, message: unknown): boolean {
    if (socket.readyState !== WebSocket.OPEN) return false;

    const serialized = JSON.stringify(message);
    const outboundBytes = Buffer.byteLength(serialized, "utf8");
    if (
      socket.bufferedAmount + outboundBytes >
      (this.options.maxOutboundBufferBytes ?? MAX_OUTBOUND_BUFFER_BYTES)
    ) {
      this.closeControllerWithGrace(
        socket,
        CLOSE_CODES.slowController,
        "Controller is not consuming messages quickly enough.",
      );
      return false;
    }

    try {
      socket.send(serialized);
      return true;
    } catch {
      socket.terminate();
      return false;
    }
  }
}
