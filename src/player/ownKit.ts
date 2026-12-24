// Our own player, as the app takes it (types.ts).
import type { PlayerKit } from './types.ts';
import * as components from './own/components.tsx';
import * as hooks from './own/hooks.ts';

export const kit: PlayerKit = { ...components, ...hooks };
