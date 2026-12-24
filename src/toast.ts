// Notifications: the list behind `toast.success(...)` and the rest. Drawn by components/ui/Toaster.tsx,
// which also runs their time (the timer bar's animation). No React or page needed here.

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastOptions {
  /** Time on screen, ms. */
  autoClose?: number;
  /** While one with this id is shown, further ones are ignored. */
  toastId?: string;
}

export interface ToastItem {
  id: string;
  type: ToastType;
  text: string;
  autoClose: number;
  /** Closed and on its way out: Toaster removes it when the motion has ended. */
  leaving: boolean;
}

const AUTO_CLOSE = 4000;

let items: readonly ToastItem[] = []; // oldest first; replaced on every change
let count = 0;
const listeners = new Set<() => void>();

function set(next: readonly ToastItem[]): void {
  items = next;
  listeners.forEach((tell) => tell());
}

export const toastStore = {
  subscribe(tell: () => void): () => void {
    listeners.add(tell);
    return () => { listeners.delete(tell); };
  },
  items: (): readonly ToastItem[] => items,
  close(id: string): void {
    if (items.some((t) => t.id === id && !t.leaving)) set(items.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
  },
  remove(id: string): void {
    set(items.filter((t) => t.id !== id));
  },
  clear(): void {
    if (items.length) set([]);
  },
};

const show = (type: ToastType) => (text: string, { autoClose = AUTO_CLOSE, toastId }: ToastOptions = {}): string => {
  const id = toastId ?? `toast-${++count}`;
  // Server messages reach here untyped: anything but text is not shown (React cannot draw an object).
  if (typeof text === 'string' && !items.some((t) => t.id === id)) set([...items, { id, type, text, autoClose, leaving: false }]);
  return id;
};

export const toast = { success: show('success'), info: show('info'), warn: show('warning'), error: show('error') };
