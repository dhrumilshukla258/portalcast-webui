import { createContext, useContext } from 'react';
import type { SocketContextProps } from '@/context/SocketContextTypes';

export const SocketContext = createContext<SocketContextProps | undefined>(
  undefined
);

/** The connection alone, for the app's own tree: SocketContext changes with every device that comes or goes, this does not. */
export const LiveSocketContext = createContext<Pick<SocketContextProps, 'socket' | 'isReceiver'>>({ socket: null, isReceiver: false });

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return context;
};
