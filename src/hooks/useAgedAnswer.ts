import { useEffect, useState } from 'react';
import { answeredAt } from '@/api/responseCache';

const AGED_MS = 60 * 60 * 1000;
const LOOK_MS = 60 * 1000;

/**
 * A number that goes up while the page is looked at and the server's last answer for `path` is over an
 * hour old (a computer that slept, a page left open). Put it in an effect's dependencies to load again:
 * what is kept is shown until the new answer is there. Without any answer it goes up again a minute later ("not found" is one).
 */
export function useAgedAnswer(path: string): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const opened = Date.now();
    const look = () => {
      if (!document.hidden && Date.now() - Math.max(answeredAt(path), opened) > AGED_MS) setTick((t) => t + 1);
    };
    const timer = setInterval(look, LOOK_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [path]);
  return tick;
}
