import { createContext } from 'react';
import type { OwnPlayer } from './player.ts';

export const PlayerContext = createContext<OwnPlayer | null>(null);
