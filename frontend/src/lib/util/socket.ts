import { browser } from '$app/environment';
import { io, Socket } from 'socket.io-client';

// Configuration
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';
const RECONNECTION_ATTEMPTS = 5;
const RECONNECTION_DELAY = 1000;

// Store active connections to prevent duplicates
const connections = new Map<string, Socket>();

export function useSocket(namespace: string): Socket | undefined {
  if (!browser) return undefined;

  // Return existing connection if available
  if (connections.has(namespace)) {
    const existing = connections.get(namespace);
    if (existing && existing.connected) {
      return existing;
    }
  }

  // Create new socket connection
  const socket = io(`${BASE_URL}${namespace}`, {
    reconnection: true,
    reconnectionAttempts: RECONNECTION_ATTEMPTS,
    reconnectionDelay: RECONNECTION_DELAY,
    timeout: 20000,
    forceNew: false,
    autoConnect: true
  });

  // Connection event handlers
  socket.on('connect', () => {
    console.log(`✅ Connected to ${namespace}`);
  });

  socket.on('disconnect', (reason) => {
    console.log(`❌ Disconnected from ${namespace}:`, reason);
    if (reason === 'io server disconnect') {
      // Server disconnected, try to reconnect
      socket.connect();
    }
  });

  socket.on('connect_error', (error) => {
    console.error(`🔴 Connection error for ${namespace}:`, error.message);
  });

  socket.on('reconnect', (attemptNumber) => {
    console.log(`🔄 Reconnected to ${namespace} after ${attemptNumber} attempts`);
  });

  socket.on('reconnect_error', (error) => {
    console.error(`🔴 Reconnection failed for ${namespace}:`, error.message);
  });

  socket.on('reconnect_failed', () => {
    console.error(`💀 Failed to reconnect to ${namespace} after ${RECONNECTION_ATTEMPTS} attempts`);
  });

  // Store the connection
  connections.set(namespace, socket);

  return socket;
}

// Cleanup function to disconnect all sockets
export function disconnectAll(): void {
  connections.forEach((socket, namespace) => {
    console.log(`🧹 Cleaning up connection to ${namespace}`);
    socket.disconnect();
  });
  connections.clear();
}

// Get connection status
export function getConnectionStatus(namespace: string): 'connected' | 'disconnected' | 'connecting' | 'not-found' {
  const socket = connections.get(namespace);
  if (!socket) return 'not-found';
  
  if (socket.connected) return 'connected';
  if (socket.disconnected) return 'disconnected';
  return 'connecting';
}

// Force reconnect a specific namespace
export function reconnectSocket(namespace: string): void {
  const socket = connections.get(namespace);
  if (socket) {
    socket.disconnect();
    socket.connect();
  }
}
