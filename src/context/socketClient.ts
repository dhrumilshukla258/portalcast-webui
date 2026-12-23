// A file of its own (40 KB): SocketContext.tsx fetches it once the first screen is up.
import { io, type Socket } from 'socket.io-client';

export type OpenSocket = (url: string, options: Parameters<typeof io>[1]) => Socket;
export const openSocket: OpenSocket = (url, options) => io(url, options);
