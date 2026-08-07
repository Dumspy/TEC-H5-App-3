import { createContext, useCallback, useContext, useEffect, useReducer, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import type { PairingDetails } from '@/src/features/pairing/pairing-payload';
import {
  createAbortCommand,
  createCommentCommand,
  createDialogResponse,
  createPairRequest,
  createPing,
  parseServerMessage,
  type CommandAckPayload,
  type CommentDeliveryMode,
  type DialogValue,
  type InteractionCommandType,
  type MessageDeltaPayload,
  type WireEnvelope,
} from '@/src/protocol/protocol';
import {
  APP_BACKGROUNDED_CLOSE_REASON,
  canReconnectInAppState,
  isRetryableDisconnect,
  reconnectDelayMs,
} from '@/src/state/reconnect-policy';
import {
  sessionReducer,
  type SessionAction,
  type SessionControllerState,
} from '@/src/state/session-state';

export type ConnectionStatus =
  | 'unpaired'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

interface ConnectionState {
  status: ConnectionStatus;
  pairing?: PairingDetails;
  session?: SessionControllerState;
  error?: string;
}

interface ConnectionContextValue extends ConnectionState {
  connect: (pairing: PairingDetails) => void;
  disconnect: () => void;
  sendComment: (text: string, mode: CommentDeliveryMode) => Promise<CommandAckPayload>;
  abortRun: () => Promise<CommandAckPayload>;
  respondToDialog: (dialogId: string, value: DialogValue) => Promise<CommandAckPayload>;
}

interface PendingCommand {
  commandType: InteractionCommandType;
  resolve: (acknowledgement: CommandAckPayload) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type Action =
  | { type: 'connect'; pairing: PairingDetails }
  | { type: 'socket.opened'; reconnecting: boolean }
  | { type: 'pair.accepted' }
  | { type: 'reconnecting'; error: string }
  | { type: 'session'; action: SessionAction }
  | { type: 'disconnected'; error: string }
  | { type: 'reset' };

const STREAM_BUFFER_MS = 50;
const COMMAND_ACK_TIMEOUT_MS = 10_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const HEARTBEAT_RESPONSE_TIMEOUT_MS = 10_000;
const initialState: ConnectionState = { status: 'unpaired' };
const ConnectionContext = createContext<ConnectionContextValue | undefined>(undefined);

export function ConnectionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(connectionReducer, initialState);
  const socketRef = useRef<WebSocket | undefined>(undefined);
  const generationRef = useRef(0);
  const pendingDeltasRef = useRef(new Map<string, MessageDeltaPayload>());
  const deltaTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingCommandsRef = useRef(new Map<string, PendingCommand>());
  const heartbeatIntervalRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const heartbeatTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingHeartbeatIdRef = useRef<string | undefined>(undefined);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reconnectAttemptRef = useRef(0);
  const reconnectEnabledRef = useRef(false);
  const backgroundCloseGenerationRef = useRef<number | undefined>(undefined);
  const pairingRef = useRef<PairingDetails | undefined>(undefined);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState ?? 'active');
  const openConnectionRef = useRef<
    ((pairing: PairingDetails, reconnecting: boolean) => void) | undefined
  >(undefined);
  const scheduleReconnectRef = useRef<
    ((pairing: PairingDetails, error: string, immediate?: boolean) => void) | undefined
  >(undefined);

  const clearHeartbeat = useCallback(() => {
    if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);
    if (heartbeatTimeoutRef.current) clearTimeout(heartbeatTimeoutRef.current);
    heartbeatIntervalRef.current = undefined;
    heartbeatTimeoutRef.current = undefined;
    pendingHeartbeatIdRef.current = undefined;
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = undefined;
  }, []);

  const flushPendingDeltas = useCallback(() => {
    if (deltaTimerRef.current) clearTimeout(deltaTimerRef.current);
    deltaTimerRef.current = undefined;
    const deltas = [...pendingDeltasRef.current.values()];
    pendingDeltasRef.current.clear();
    if (deltas.length > 0) {
      dispatch({ type: 'session', action: { type: 'message.deltas', deltas } });
    }
  }, []);

  const clearPendingDeltas = useCallback(() => {
    if (deltaTimerRef.current) clearTimeout(deltaTimerRef.current);
    deltaTimerRef.current = undefined;
    pendingDeltasRef.current.clear();
  }, []);

  const clearPendingCommands = useCallback((message: string) => {
    for (const pending of pendingCommandsRef.current.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
    }
    pendingCommandsRef.current.clear();
  }, []);

  const sendInteractionCommand = useCallback(
    (
      command: WireEnvelope<InteractionCommandType, unknown>,
    ): Promise<CommandAckPayload> => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error('Pi Companion is not connected.'));
      }

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingCommandsRef.current.delete(command.id);
          reject(new Error('Pi did not acknowledge the command.'));
        }, COMMAND_ACK_TIMEOUT_MS);

        pendingCommandsRef.current.set(command.id, {
          commandType: command.type,
          resolve,
          reject,
          timer,
        });

        try {
          socket.send(JSON.stringify(command));
        } catch (error) {
          clearTimeout(timer);
          pendingCommandsRef.current.delete(command.id);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
    [],
  );

  const sendComment = useCallback(
    (text: string, mode: CommentDeliveryMode) => {
      try {
        return sendInteractionCommand(createCommentCommand(text, mode));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    [sendInteractionCommand],
  );

  const abortRun = useCallback(
    () => sendInteractionCommand(createAbortCommand()),
    [sendInteractionCommand],
  );

  const respondToDialog = useCallback(
    (dialogId: string, value: DialogValue) => {
      try {
        return sendInteractionCommand(createDialogResponse(dialogId, value));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    [sendInteractionCommand],
  );

  const queueDelta = useCallback(
    (delta: MessageDeltaPayload) => {
      const pending = pendingDeltasRef.current.get(delta.messageId);
      pendingDeltasRef.current.set(delta.messageId, {
        ...delta,
        delta: (pending?.delta ?? '') + delta.delta,
        timestamp: pending?.timestamp ?? delta.timestamp,
      });
      if (!deltaTimerRef.current) {
        deltaTimerRef.current = setTimeout(flushPendingDeltas, STREAM_BUFFER_MS);
      }
    },
    [flushPendingDeltas],
  );

  const openConnection = useCallback(
    (pairing: PairingDetails, reconnecting: boolean) => {
      generationRef.current += 1;
      const generation = generationRef.current;
      clearReconnectTimer();
      clearPendingDeltas();
      clearPendingCommands(
        reconnecting ? 'The connection was interrupted.' : 'Starting a new pairing connection.',
      );
      clearHeartbeat();
      socketRef.current?.close(1000, 'Starting a new pairing connection.');
      dispatch(
        reconnecting
          ? { type: 'reconnecting', error: 'Reconnecting to Pi…' }
          : { type: 'connect', pairing },
      );

      const socket = new WebSocket(pairing.endpoint);
      socketRef.current = socket;
      let authenticated = false;
      let reportedError: string | undefined;
      let protocolRejected = false;

      const sendHeartbeat = () => {
        if (
          generationRef.current !== generation ||
          !authenticated ||
          socket.readyState !== WebSocket.OPEN
        ) {
          return;
        }

        const heartbeat = createPing();
        pendingHeartbeatIdRef.current = heartbeat.id;
        socket.send(JSON.stringify(heartbeat));
        if (heartbeatTimeoutRef.current) clearTimeout(heartbeatTimeoutRef.current);
        heartbeatTimeoutRef.current = setTimeout(() => {
          if (
            generationRef.current !== generation ||
            pendingHeartbeatIdRef.current !== heartbeat.id
          ) {
            return;
          }
          reportedError = 'The Pi Companion connection stopped responding.';
          socket.close(4410, 'Heartbeat timed out.');
        }, HEARTBEAT_RESPONSE_TIMEOUT_MS);
      };

      const startHeartbeat = () => {
        clearHeartbeat();
        sendHeartbeat();
        heartbeatIntervalRef.current = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
      };

      socket.onopen = () => {
        if (generationRef.current !== generation) return;
        dispatch({ type: 'socket.opened', reconnecting });
        socket.send(JSON.stringify(createPairRequest(pairing.token)));
      };

      socket.onmessage = (event) => {
        if (generationRef.current !== generation || typeof event.data !== 'string') return;

        try {
          const message = parseServerMessage(event.data);
          if (message.type === 'pair.accepted') {
            if (message.payload.sessionId !== pairing.sessionId) {
              throw new Error('The host acknowledged a different Pi session.');
            }
            authenticated = true;
            reconnectAttemptRef.current = 0;
            startHeartbeat();
            return;
          }

          if (message.type === 'protocol.error') throw new Error(message.payload.message);
          if (!authenticated) throw new Error('The host sent session data before authentication.');

          switch (message.type) {
            case 'pong':
              if (message.id !== pendingHeartbeatIdRef.current) return;
              if (heartbeatTimeoutRef.current) clearTimeout(heartbeatTimeoutRef.current);
              heartbeatTimeoutRef.current = undefined;
              pendingHeartbeatIdRef.current = undefined;
              break;

            case 'command.ack': {
              const pending = pendingCommandsRef.current.get(message.id);
              if (!pending) return;
              clearTimeout(pending.timer);
              pendingCommandsRef.current.delete(message.id);
              if (pending.commandType !== message.payload.commandType) {
                const error = new Error('The host acknowledged a different command type.');
                pending.reject(error);
                throw error;
              }
              if (message.payload.status === 'accepted') {
                pending.resolve(message.payload);
              } else {
                pending.reject(new Error(message.payload.message ?? 'Pi rejected the command.'));
              }
              break;
            }

            case 'session.snapshot':
              if (message.payload.session.id !== pairing.sessionId) {
                throw new Error('The host snapshot belongs to a different Pi session.');
              }
              clearPendingDeltas();
              dispatch({ type: 'session', action: { type: 'snapshot', snapshot: message.payload } });
              dispatch({ type: 'pair.accepted' });
              break;

            case 'session.state':
              dispatch({
                type: 'session',
                action: { type: 'session.state', runState: message.payload.runState },
              });
              break;

            case 'message.started':
              dispatch({ type: 'session', action: { type: 'message.started', payload: message.payload } });
              break;

            case 'message.delta':
              queueDelta(message.payload);
              break;

            case 'message.completed':
              flushPendingDeltas();
              dispatch({
                type: 'session',
                action: { type: 'message.completed', payload: message.payload },
              });
              break;

            case 'tool.started':
              flushPendingDeltas();
              dispatch({
                type: 'session',
                action: { type: 'tool.started', payload: message.payload },
              });
              break;

            case 'tool.completed':
              flushPendingDeltas();
              dispatch({
                type: 'session',
                action: { type: 'tool.completed', payload: message.payload },
              });
              break;

            case 'dialog.opened':
              flushPendingDeltas();
              dispatch({
                type: 'session',
                action: { type: 'dialog.opened', payload: message.payload },
              });
              break;

            case 'dialog.resolved':
              dispatch({
                type: 'session',
                action: { type: 'dialog.resolved', dialogId: message.payload.dialogId },
              });
              break;
          }
        } catch (error) {
          reportedError = error instanceof Error ? error.message : String(error);
          protocolRejected = true;
          clearHeartbeat();
          clearPendingDeltas();
          clearPendingCommands(reportedError);
          socket.close(1002, 'Invalid protocol message.');
        }
      };

      socket.onerror = () => {
        // React Native exposes connection details through the following close event.
      };

      socket.onclose = (event) => {
        if (generationRef.current !== generation) return;
        socketRef.current = undefined;
        clearHeartbeat();
        flushPendingDeltas();
        const reason = reportedError ?? closeReason(event.code, event.reason);
        clearPendingCommands(reason);
        const wasBackgroundClose = backgroundCloseGenerationRef.current === generation;
        if (wasBackgroundClose) backgroundCloseGenerationRef.current = undefined;
        if (
          reconnectEnabledRef.current &&
          (wasBackgroundClose ||
            isRetryableDisconnect(event.code, event.reason, protocolRejected))
        ) {
          scheduleReconnectRef.current?.(pairing, reason);
        } else {
          reconnectEnabledRef.current = false;
          dispatch({ type: 'disconnected', error: reason });
        }
      };
    },
    [
      clearHeartbeat,
      clearPendingCommands,
      clearPendingDeltas,
      clearReconnectTimer,
      flushPendingDeltas,
      queueDelta,
    ],
  );
  openConnectionRef.current = openConnection;

  const scheduleReconnect = useCallback(
    (pairing: PairingDetails, error: string, immediate = false) => {
      clearReconnectTimer();
      if (!reconnectEnabledRef.current) return;
      if (!canReconnectInAppState(appStateRef.current)) {
        dispatch({ type: 'disconnected', error });
        return;
      }

      const attempt = reconnectAttemptRef.current;
      const delay = immediate ? 0 : reconnectDelayMs(attempt);
      if (delay === undefined) {
        reconnectEnabledRef.current = false;
        dispatch({
          type: 'disconnected',
          error: `${error} Automatic reconnect attempts have stopped; pair again to retry.`,
        });
        return;
      }

      reconnectAttemptRef.current = immediate ? attempt : attempt + 1;
      dispatch({ type: 'reconnecting', error });
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = undefined;
        if (
          reconnectEnabledRef.current &&
          canReconnectInAppState(appStateRef.current)
        ) {
          openConnectionRef.current?.(pairing, true);
        }
      }, delay);
    },
    [clearReconnectTimer],
  );
  scheduleReconnectRef.current = scheduleReconnect;

  const connect = useCallback(
    (pairing: PairingDetails) => {
      reconnectEnabledRef.current = true;
      reconnectAttemptRef.current = 0;
      backgroundCloseGenerationRef.current = undefined;
      pairingRef.current = pairing;
      openConnection(pairing, false);
    },
    [openConnection],
  );

  const disconnect = useCallback(() => {
    reconnectEnabledRef.current = false;
    reconnectAttemptRef.current = 0;
    backgroundCloseGenerationRef.current = undefined;
    pairingRef.current = undefined;
    generationRef.current += 1;
    clearReconnectTimer();
    clearPendingDeltas();
    clearPendingCommands('Unpaired from Pi Companion.');
    clearHeartbeat();
    socketRef.current?.close(1000, 'Unpaired from the app.');
    socketRef.current = undefined;
    dispatch({ type: 'reset' });
  }, [clearHeartbeat, clearPendingCommands, clearPendingDeltas, clearReconnectTimer]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      appStateRef.current = nextState;

      if (nextState === 'background') {
        clearReconnectTimer();
        clearHeartbeat();
        const socket = socketRef.current;
        if (
          socket &&
          (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
        ) {
          backgroundCloseGenerationRef.current = generationRef.current;
          socket.close(1000, APP_BACKGROUNDED_CLOSE_REASON);
        }
        return;
      }

      if (nextState === 'active') {
        const pairing = pairingRef.current;
        const socket = socketRef.current;
        if (
          reconnectEnabledRef.current &&
          pairing &&
          (!socket || socket.readyState === WebSocket.CLOSED)
        ) {
          scheduleReconnectRef.current?.(
            pairing,
            'Reconnecting after Pi Companion returned to the foreground.',
            true,
          );
        }
      }
    });

    return () => subscription.remove();
  }, [clearHeartbeat, clearReconnectTimer]);

  useEffect(
    () => () => {
      reconnectEnabledRef.current = false;
      backgroundCloseGenerationRef.current = undefined;
      pairingRef.current = undefined;
      generationRef.current += 1;
      clearReconnectTimer();
      clearPendingDeltas();
      clearPendingCommands('Pi Companion closed.');
      clearHeartbeat();
      socketRef.current?.close(1000, 'App closed.');
    },
    [clearHeartbeat, clearPendingCommands, clearPendingDeltas, clearReconnectTimer],
  );

  return (
    <ConnectionContext.Provider
      value={{ ...state, connect, disconnect, sendComment, abortRun, respondToDialog }}>
      {children}
    </ConnectionContext.Provider>
  );
}

export function useConnection(): ConnectionContextValue {
  const value = useContext(ConnectionContext);
  if (!value) throw new Error('useConnection must be used inside ConnectionProvider.');
  return value;
}

function connectionReducer(state: ConnectionState, action: Action): ConnectionState {
  switch (action.type) {
    case 'connect':
      return { status: 'connecting', pairing: action.pairing };
    case 'socket.opened':
      return action.reconnecting
        ? { ...state, status: 'reconnecting', error: 'Authenticating the reconnected session…' }
        : { ...state, status: 'authenticating', error: undefined };
    case 'pair.accepted':
      return { ...state, status: 'connected', error: undefined };
    case 'reconnecting':
      return { ...state, status: 'reconnecting', error: action.error };
    case 'session':
      return { ...state, session: sessionReducer(state.session, action.action) };
    case 'disconnected':
      return { ...state, status: 'disconnected', error: action.error };
    case 'reset':
      return initialState;
  }
}

function closeReason(code: number, reason: string): string {
  if (reason) return reason;
  if (code === 4401) return 'Authentication failed. Run /companion in Pi and scan again.';
  if (code === 4403) return 'Another controller is already connected to this Pi session.';
  if (code === 4406) return 'The host uses an unsupported protocol version.';
  if (code === 4408) return 'Pairing timed out before authentication completed.';
  if (code === 4410) return 'The Pi Companion connection stopped responding.';
  if (code === 4420) return 'The phone could not consume session updates quickly enough.';
  if (code === 4429) return 'The Pi Companion connection limit was exceeded.';
  if (code === 1001) return 'The Pi Companion host stopped sharing.';
  return 'The connection to Pi was interrupted.';
}
