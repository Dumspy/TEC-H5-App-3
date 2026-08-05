import { createContext, useCallback, useContext, useEffect, useReducer, useRef } from 'react';

import type { PairingDetails } from '@/src/features/pairing/pairing-payload';
import {
  createAbortCommand,
  createCommentCommand,
  createDialogResponse,
  createPairRequest,
  parseServerMessage,
  type CommandAckPayload,
  type CommentDeliveryMode,
  type DialogValue,
  type InteractionCommandType,
  type MessageDeltaPayload,
  type WireEnvelope,
} from '@/src/protocol/protocol';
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
  | 'disconnected';

export interface ConnectionState {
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
  | { type: 'socket.opened' }
  | { type: 'pair.accepted' }
  | { type: 'session'; action: SessionAction }
  | { type: 'disconnected'; error: string }
  | { type: 'reset' };

const STREAM_BUFFER_MS = 50;
const COMMAND_ACK_TIMEOUT_MS = 10_000;
const initialState: ConnectionState = { status: 'unpaired' };
const ConnectionContext = createContext<ConnectionContextValue | undefined>(undefined);

export function ConnectionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(connectionReducer, initialState);
  const socketRef = useRef<WebSocket | undefined>(undefined);
  const generationRef = useRef(0);
  const pendingDeltasRef = useRef(new Map<string, MessageDeltaPayload>());
  const deltaTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingCommandsRef = useRef(new Map<string, PendingCommand>());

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

  const connect = useCallback(
    (pairing: PairingDetails) => {
      generationRef.current += 1;
      const generation = generationRef.current;
      clearPendingDeltas();
      clearPendingCommands('Starting a new pairing connection.');
      socketRef.current?.close(1000, 'Starting a new pairing connection.');
      dispatch({ type: 'connect', pairing });

      const socket = new WebSocket(pairing.endpoint);
      socketRef.current = socket;
      let authenticated = false;
      let reportedError: string | undefined;

      socket.onopen = () => {
        if (generationRef.current !== generation) return;
        dispatch({ type: 'socket.opened' });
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
            dispatch({ type: 'pair.accepted' });
            return;
          }

          if (message.type === 'protocol.error') throw new Error(message.payload.message);
          if (!authenticated) throw new Error('The host sent session data before authentication.');

          if (message.type === 'command.ack') {
            const pending = pendingCommandsRef.current.get(message.id);
            if (!pending) return;
            clearTimeout(pending.timer);
            pendingCommandsRef.current.delete(message.id);
            if (pending.commandType !== message.payload.commandType) {
              const error = new Error('The host acknowledged a different command type.');
              pending.reject(error);
              throw error;
            }
            if (message.payload.status === 'accepted') pending.resolve(message.payload);
            else pending.reject(new Error(message.payload.message ?? 'Pi rejected the command.'));
          } else if (message.type === 'session.snapshot') {
            if (message.payload.session.id !== pairing.sessionId) {
              throw new Error('The host snapshot belongs to a different Pi session.');
            }
            clearPendingDeltas();
            dispatch({ type: 'session', action: { type: 'snapshot', snapshot: message.payload } });
          } else if (message.type === 'session.state') {
            dispatch({
              type: 'session',
              action: { type: 'session.state', runState: message.payload.runState },
            });
          } else if (message.type === 'message.started') {
            dispatch({ type: 'session', action: { type: 'message.started', payload: message.payload } });
          } else if (message.type === 'message.delta') {
            queueDelta(message.payload);
          } else if (message.type === 'message.completed') {
            flushPendingDeltas();
            dispatch({
              type: 'session',
              action: { type: 'message.completed', payload: message.payload },
            });
          } else if (message.type === 'tool.started') {
            flushPendingDeltas();
            dispatch({
              type: 'session',
              action: { type: 'tool.started', payload: message.payload },
            });
          } else if (message.type === 'tool.completed') {
            flushPendingDeltas();
            dispatch({
              type: 'session',
              action: { type: 'tool.completed', payload: message.payload },
            });
          } else if (message.type === 'dialog.opened') {
            flushPendingDeltas();
            dispatch({
              type: 'session',
              action: { type: 'dialog.opened', payload: message.payload },
            });
          } else if (message.type === 'dialog.resolved') {
            dispatch({
              type: 'session',
              action: { type: 'dialog.resolved', dialogId: message.payload.dialogId },
            });
          }
        } catch (error) {
          reportedError = error instanceof Error ? error.message : String(error);
          clearPendingDeltas();
          clearPendingCommands(reportedError);
          dispatch({ type: 'disconnected', error: reportedError });
          socket.close(1002, 'Invalid protocol message.');
        }
      };

      socket.onerror = () => {
        // React Native exposes connection details through the following close event.
      };

      socket.onclose = (event) => {
        if (generationRef.current !== generation) return;
        socketRef.current = undefined;
        flushPendingDeltas();
        const reason = reportedError ?? closeReason(event.code, event.reason);
        clearPendingCommands(reason);
        dispatch({ type: 'disconnected', error: reason });
      };
    },
    [clearPendingCommands, clearPendingDeltas, flushPendingDeltas, queueDelta],
  );

  const disconnect = useCallback(() => {
    generationRef.current += 1;
    clearPendingDeltas();
    clearPendingCommands('Unpaired from Pi Companion.');
    socketRef.current?.close(1000, 'Unpaired from the app.');
    socketRef.current = undefined;
    dispatch({ type: 'reset' });
  }, [clearPendingCommands, clearPendingDeltas]);

  useEffect(
    () => () => {
      generationRef.current += 1;
      clearPendingDeltas();
      clearPendingCommands('Pi Companion closed.');
      socketRef.current?.close(1000, 'App closed.');
    },
    [clearPendingCommands, clearPendingDeltas],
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
      return { ...state, status: 'authenticating', error: undefined };
    case 'pair.accepted':
      return { ...state, status: 'connected', error: undefined };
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
  if (code === 1001) return 'The Pi Companion host stopped sharing.';
  return 'Disconnected from Pi. Check the network and pair again.';
}
