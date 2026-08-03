import { createContext, useCallback, useContext, useEffect, useReducer, useRef } from 'react';

import type { PairingDetails } from '@/src/features/pairing/pairing-payload';
import {
  createPairRequest,
  parseServerMessage,
  type SessionSnapshotPayload,
} from '@/src/protocol/protocol';

export type ConnectionStatus =
  | 'unpaired'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'disconnected';

export interface ConnectionState {
  status: ConnectionStatus;
  pairing?: PairingDetails;
  snapshot?: SessionSnapshotPayload;
  error?: string;
}

interface ConnectionContextValue extends ConnectionState {
  connect: (pairing: PairingDetails) => void;
  disconnect: () => void;
}

type Action =
  | { type: 'connect'; pairing: PairingDetails }
  | { type: 'socket.opened' }
  | { type: 'pair.accepted' }
  | { type: 'snapshot'; snapshot: SessionSnapshotPayload }
  | { type: 'disconnected'; error: string }
  | { type: 'reset' };

const initialState: ConnectionState = { status: 'unpaired' };
const ConnectionContext = createContext<ConnectionContextValue | undefined>(undefined);

export function ConnectionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(connectionReducer, initialState);
  const socketRef = useRef<WebSocket | undefined>(undefined);
  const generationRef = useRef(0);

  const connect = useCallback((pairing: PairingDetails) => {
    generationRef.current += 1;
    const generation = generationRef.current;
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
        } else if (message.type === 'session.snapshot') {
          if (!authenticated) throw new Error('The host sent session data before authentication.');
          if (message.payload.session.id !== pairing.sessionId) {
            throw new Error('The host snapshot belongs to a different Pi session.');
          }
          dispatch({ type: 'snapshot', snapshot: message.payload });
        } else {
          throw new Error(message.payload.message);
        }
      } catch (error) {
        reportedError = error instanceof Error ? error.message : String(error);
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
      const reason = reportedError ?? closeReason(event.code, event.reason);
      dispatch({ type: 'disconnected', error: reason });
    };
  }, []);

  const disconnect = useCallback(() => {
    generationRef.current += 1;
    socketRef.current?.close(1000, 'Unpaired from the app.');
    socketRef.current = undefined;
    dispatch({ type: 'reset' });
  }, []);

  useEffect(
    () => () => {
      generationRef.current += 1;
      socketRef.current?.close(1000, 'App closed.');
    },
    [],
  );

  return (
    <ConnectionContext.Provider value={{ ...state, connect, disconnect }}>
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
    case 'snapshot':
      return { ...state, snapshot: action.snapshot };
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
