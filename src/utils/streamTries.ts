/**
 * What the player does again by itself when a stream stops and hls.js' own quiet retries are used up, how fast, and
 * when it gives up. The rule is shared
 * with the Android and Apple TV apps (tests/shared-cases/stream-tries.json; Android: playback/StreamTries.kt).
 * It starts anew after a minute of playing: that a stream opened is not enough, one that opens and ends, or is
 * refused, each time would go round without end.
 */
const STEADY_MS = 60_000;
const GIVE_UP_MS = 60_000;
const PAUSES_MS = [0, 1_000, 2_000, 5_000, 10_000, 20_000];
/** 404: it is not there. The first pauses only. */
const MISSING_TRIES = 4;
/** Before the first picture ever came. */
const FIRST_TRIES = 5;
/** While the picture plays on from what is loaded: soon enough to be back before that is used up. */
const HELD_PAUSE_MS = 2_000;
const HELD_TRIES = 2;

export function createStreamTries() {
  let askedAnew = false;
  let hasPlayed = false;
  let tries = 0;
  let missing = 0;
  /** Since the first failure, without the time it played. */
  let spent = 0;
  let failedAt: number | null = null;
  let playsSince: number | null = null;

  /** The viewer wants it again, or it played for a minute. */
  const reset = (): void => {
    askedAnew = false;
    tries = 0;
    missing = 0;
    spent = 0;
    failedAt = null;
    playsSince = null;
  };
  /** It is open or playing at `now`. */
  const plays = (now: number): void => {
    hasPlayed = true;
    if (failedAt !== null) spent += now - failedAt;
    failedAt = null;
    playsSince ??= now;
    if (now - playsSince >= STEADY_MS) reset();
  };
  const stopped = (now: number): void => {
    if (playsSince !== null) plays(now);
    playsSince = null;
  };
  return {
    reset,
    /** Another title or channel. */
    begin: (): void => {
      reset();
      hasPlayed = false;
    },
    plays,
    /** It opened and the viewer has it paused: that time is not spent on trying. */
    rests: (now: number): void => {
      if (failedAt !== null) spent += now - failedAt;
      failedAt = null;
    },
    /**
     * It failed, ended or stalled: how long until it is opened again; null: give up. `isHeld`: the picture plays on
     * from what is loaded; it is never given up then, and counts for little.
     */
    failed: (now: number, status?: number, isHeld = false): number | null => {
      stopped(now);
      if (failedAt !== null) spent += now - failedAt;
      failedAt = now;
      const pause = PAUSES_MS[Math.min(tries, PAUSES_MS.length - 1)];
      if (isHeld) {
        tries = Math.max(tries, Math.min(tries + 1, HELD_TRIES));
        return Math.min(pause, HELD_PAUSE_MS);
      }
      if (status === 404) {
        missing += 1;
        if (missing > MISSING_TRIES) return null;
      }
      if (spent + pause > GIVE_UP_MS || (!hasPlayed && tries >= FIRST_TRIES)) return null;
      tries += 1;
      return pause;
    },
    /** A refused link is asked for anew once. */
    mayAskAnew: (now: number): boolean => {
      stopped(now);
      const may = !askedAnew;
      askedAnew = true;
      return may;
    },
  };
}

/** A stream of which nothing more comes for this long while it should play has failed (the TV apps wait as long). */
const STALL_MS = 30_000;
/** A pause that took this much longer than asked: the device slept. (A tab in the background is up to a minute late.) */
const SLEPT_MS = 120_000;

interface FailedHow {
  status?: number;
  /** It played and stopped by itself. */
  stopped?: boolean;
  /** How it goes on without the player being built anew; what is loaded plays on meanwhile. */
  inPlace?: () => void;
  /** The picture plays on meanwhile. */
  isHeld?: boolean;
}

/** The rule above with its timers. None runs while the stream plays well. */
export function createStreamRetry(on: {
  /** It is opened again in a moment. */
  waiting: (how: FailedHow) => void;
  again: () => void;
  /** It is open; whether a picture comes is not known yet. */
  opened: () => void;
  plays: () => void;
  giveUp: (message: string) => void;
  stalled: () => void;
  /** How far the stream is loaded, in seconds. */
  loaded: () => number;
}, now: () => number = Date.now) {
  const tries = createStreamTries();
  let pending: ReturnType<typeof setTimeout> | undefined;
  let pendingInPlace = false;
  let act = on.again;
  let stall: ReturnType<typeof setTimeout> | undefined;

  const stop = (): void => {
    clearTimeout(pending);
    clearTimeout(stall);
    pending = undefined;
    stall = undefined;
  };
  /** It should play and does not (yet). */
  const waits = (): void => {
    if (pending !== undefined || stall !== undefined) return;
    const loaded = on.loaded();
    stall = setTimeout(() => {
      stall = undefined;
      // Slow, but it comes.
      if (on.loaded() > loaded) waits();
      else on.stalled();
    }, STALL_MS);
  };
  const quiet = (): void => {
    clearTimeout(stall);
    stall = undefined;
  };
  return {
    stop,
    waits,
    /** The viewer paused it. */
    quiet,
    /** A stream starts; `same`: what played before, with another link, which goes on with its tries. */
    begin: (same: boolean): void => {
      stop();
      if (!same) tries.begin();
      waits();
    },
    /** The pause until the next try, null when it gave up, undefined when one is waiting already. */
    failed: (message: string, how: FailedHow = {}): number | null | undefined => {
      if (pending !== undefined) {
        // It cannot go on in place after all.
        if (!how.inPlace) {
          act = on.again;
          pendingInPlace = false;
        }
        return undefined;
      }
      quiet();
      const pause = tries.failed(now(), how.status, how.isHeld);
      if (pause === null) {
        on.giveUp(message);
        return null;
      }
      on.waiting(how);
      const due = now() + pause;
      pendingInPlace = !!how.inPlace;
      act = how.inPlace ?? on.again;
      pending = setTimeout(() => {
        pending = undefined;
        // Tries made before it slept say nothing about now.
        if (now() - due > SLEPT_MS) tries.reset();
        waits();
        act();
      }, pause);
      return pause;
    },
    /** It opened (an HLS stream as soon as its playlist came): not yet a picture, so not yet played. */
    opened: (isPaused: boolean): void => {
      // The last player's: another one is coming.
      if (pending !== undefined && !pendingInPlace) return;
      quiet();
      if (isPaused) tries.rests(now());
      on.opened();
    },
    /** The picture moves: what was going to replace it is not needed. */
    playing: (): void => {
      quiet();
      if (pending !== undefined && !pendingInPlace) {
        clearTimeout(pending);
        pending = undefined;
      }
      tries.plays(now());
      on.plays();
    },
    /** It plays on (many times a second). */
    plays: (): void => {
      // The last word of a player that is about to be replaced.
      if (pending !== undefined && !pendingInPlace) return;
      if (stall !== undefined) quiet();
      tries.plays(now());
      if (pending === undefined) on.plays();
    },
    mayAskAnew: (): boolean => tries.mayAskAnew(now()),
    reset: tries.reset,
  };
}
