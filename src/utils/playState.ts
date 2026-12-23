/** vidstack's own word, as far as it goes. */
interface PlayerSays {
  started?: boolean;
  paused?: boolean;
  playing?: boolean;
}

/**
 * Whether the picture moves and whether the viewer has it paused. vidstack alone does not tell: its `playing` stays
 * true after the browser's own player failed, and a stream that ends says `pause` first. While the player is replaced
 * the viewer's choice is kept for the one that comes.
 */
export function createPlayState(says: () => PlayerSays | undefined) {
  let isDead = false;
  let isReplaced = false;
  let pausedByViewer = false;
  let startsPaused = false;
  const isPaused = (): boolean => (isReplaced || !says()?.started ? startsPaused : !!says()?.paused);
  return {
    isPlaying: (): boolean => !isDead && !isReplaced && !!says()?.playing,
    isPaused,
    isReplaced: (): boolean => isReplaced,
    startsPaused: (): boolean => startsPaused,
    /** The `pause` event; `byViewer`: a button or key asked for it. */
    paused: (byViewer: boolean): void => { if (!isReplaced) pausedByViewer = byViewer; },
    /** The `playing` event. */
    plays: (): void => {
      isDead = false;
      isReplaced = false;
      pausedByViewer = false;
    },
    /** The browser's own player gave an error: nothing moves any more. */
    fails: (): void => { isDead = true; },
    /** Another player takes over; `ended`: the stream came to its end. */
    replace: (ended = false): void => {
      startsPaused = ended && !isReplaced ? pausedByViewer : isPaused();
      isReplaced = true;
    },
    /** The player that is there now is the one: it opened. */
    keep: (): void => { isReplaced = false; },
    choose: (paused: boolean): void => { startsPaused = paused; },
    /** Something else plays. */
    begin: (): void => {
      isDead = false;
      isReplaced = false;
      pausedByViewer = false;
      startsPaused = false;
    },
  };
}

/** hls.js' words for a codec this browser does not have. */
const NO_CODEC = /IncompatibleCodecs|bufferAddCodecError/;
export const isMissingCodec = (details: unknown): boolean => NO_CODEC.test(String(details));

/** A stream that never began and that the browser's own player calls unplayable (4): not there, or no format of its. */
export const UNBEGUN_TRIES = 2;
