/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useMemo, useRef, useState } from 'react';
import { formatTime } from '@/utils/helpers';
import { scrubStepMs, SEEK_STEP_MS } from '@/utils/scrubSpeed';
import type { SeekOverlayData } from '@/types';

// Owns the "hold skip button to accelerate seek distance" behavior and its
// overlay — extracted from VideoContext.tsx. Needs `showControlsAndCursor`
// from the parent (controls-visibility is owned there) for the non-left/right
// skip case.
export function useVideoSeek(
  playerRef: React.RefObject<any>,
  showControlsAndCursor: () => void,
  setControlsVisible: (v: boolean) => void,
  /** The film while its player is replaced: where the next one starts. */
  away: React.RefObject<{ at: number; duration: number } | null>
) {
  const seekRunTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekRunStart = useRef<number | null>(null);
  const seekRunLevel = useRef<number>(0);
  const seekRunDirection = useRef<number>(0);
  const seekFadeOutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [seekOverlay, setSeekOverlay] = useState<SeekOverlayData | null>(null);

  const SEEK_LEVELS = useMemo(() => [10, 30, 60, 180], []);

  const readTimes = useCallback(() => {
    const kept = away.current;
    if (kept) return { durationMs: kept.duration * 1000, positionMs: kept.at * 1000, seek: (seconds: number) => { kept.at = seconds; } };
    const player = playerRef.current;
    if (!player) return null;
    return {
      durationMs: (player.state?.duration || player.duration || 0) * 1000,
      positionMs: (player.state?.currentTime || player.currentTime || 0) * 1000,
      seek: (seconds: number) => { player.currentTime = seconds; },
    };
  }, [away, playerRef]);

  const handleSkipButtonClick = useCallback(
    (seconds: number, isLeftRight: boolean = false) => {
      const times = readTimes();
      if (!times) return;

      const direction = seconds > 0 ? 1 : -1;

      const currentDuration = times.durationMs / 1000;
      const currentTime = times.positionMs / 1000;

      if (seekRunTimer.current) clearTimeout(seekRunTimer.current);
      if (seekFadeOutTimer.current) clearTimeout(seekFadeOutTimer.current);

      if (
        seekRunStart.current === null ||
        seekRunDirection.current !== direction
      ) {
        seekRunStart.current = currentTime;
        seekRunLevel.current = 0;
        seekRunDirection.current = direction;
      } else {
        seekRunLevel.current += 1;
      }

      const maxLevelIndex = SEEK_LEVELS.length - 1;
      const offset =
        seekRunLevel.current <= maxLevelIndex
          ? SEEK_LEVELS[seekRunLevel.current]
          : SEEK_LEVELS[maxLevelIndex] +
            (seekRunLevel.current - maxLevelIndex) * 60;

      const targetTime = Math.max(
        0,
        Math.min(currentDuration, seekRunStart.current! + offset * direction)
      );

      times.seek(targetTime);

      setSeekOverlay({
        visible: true,
        text: `${direction > 0 ? '+' : '-'}${offset}s`,
        time: formatTime(targetTime),
        isLeftRight,
      });

      if (!isLeftRight) {
        showControlsAndCursor();
      }

      seekRunTimer.current = setTimeout(() => {
        seekRunStart.current = null;
        seekRunLevel.current = 0;
        if (isLeftRight) {
          setControlsVisible(false);
        }
        seekFadeOutTimer.current = setTimeout(() => {
          setSeekOverlay(null);
          seekFadeOutTimer.current = null;
        }, 300);
      }, 1500);
    },
    [SEEK_LEVELS, showControlsAndCursor, setControlsVisible, readTimes]
  );

  // --- TV remote: the TV app's seek (PlayerViewModel.seekBy / scrubHeld / scrubRelease) ---
  // A press jumps 10 s. Held, the bar moves without seeking (starts slow, speeds up to a top
  // speed set by the title's length, see utils/scrubSpeed.ts) and one seek is made on release.
  const scrub = useRef<{ start: number; last: number; from: number; target: number } | null>(null);
  const scrubSafetyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tvOverlayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideTvOverlayLater = useCallback(() => {
    if (tvOverlayTimer.current) clearTimeout(tvOverlayTimer.current);
    tvOverlayTimer.current = setTimeout(() => {
      setSeekOverlay(null);
      tvOverlayTimer.current = null;
    }, 1500);
  }, []);

  const seekBy = useCallback(
    (direction: 1 | -1) => {
      const t = readTimes();
      if (!t) return;
      if (tvOverlayTimer.current) clearTimeout(tvOverlayTimer.current);
      const target = Math.max(0, Math.min(t.durationMs || Infinity, t.positionMs + direction * SEEK_STEP_MS));
      t.seek(target / 1000);
      setSeekOverlay({
        visible: true,
        text: `${direction > 0 ? '+' : '-'}${SEEK_STEP_MS / 1000}s`,
        time: formatTime(target / 1000),
        isLeftRight: true,
      });
      hideTvOverlayLater();
    },
    [readTimes, hideTvOverlayLater]
  );

  const scrubRelease = useCallback((): boolean => {
    const s = scrub.current;
    if (!s) return false;
    scrub.current = null;
    if (scrubSafetyTimer.current) clearTimeout(scrubSafetyTimer.current);
    const t = readTimes();
    t?.seek(s.target / 1000);
    hideTvOverlayLater();
    return true;
  }, [readTimes, hideTvOverlayLater]);

  const scrubHeld = useCallback(
    (direction: 1 | -1) => {
      const t = readTimes();
      if (!t || !t.durationMs) return;
      if (tvOverlayTimer.current) clearTimeout(tvOverlayTimer.current);
      const now = Date.now();
      const s = scrub.current;
      if (!s) {
        scrub.current = { start: now, last: now, from: t.positionMs, target: t.positionMs };
      } else {
        const delta = scrubStepMs(now - s.start, now - s.last, t.durationMs);
        s.last = now;
        s.target = Math.max(0, Math.min(t.durationMs, s.target + direction * delta));
      }
      const cur = scrub.current!;
      const moved = Math.abs(cur.target - cur.from) / 1000;
      setSeekOverlay({
        visible: true,
        text: `${cur.target >= cur.from ? '+' : '-'}${formatTime(moved)}`,
        time: formatTime(cur.target / 1000),
        isLeftRight: true,
      });
      // A key-up that never arrives must not leave the bar hanging: seek where it is.
      if (scrubSafetyTimer.current) clearTimeout(scrubSafetyTimer.current);
      scrubSafetyTimer.current = setTimeout(() => scrubRelease(), 1000);
    },
    [readTimes, scrubRelease]
  );

  return { seekOverlay, handleSkipButtonClick, seekBy, scrubHeld, scrubRelease };
}
