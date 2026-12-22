/**
 * Holding Left/Right in the player on a TV: the bar starts at 30x and speeds up over 3 s to a
 * top speed that crosses the whole title in about 10 s (at least 120x), then stays there. The
 * same rule as the TV app's PlayerViewModel.scrubStepMs (cases in
 * tests/shared-cases/scrub-speed.json, run by both apps' tests).
 */
export const SCRUB_START_SPEED = 30;
export const SCRUB_MIN_TOP_SPEED = 120;
export const SCRUB_CROSS_MS = 10_000;
export const SCRUB_RAMP_MS = 3_000;
/** A press (not a hold) moves this far, as on the TV app. */
export const SEEK_STEP_MS = 10_000;

/** Top speed for a title of `durationMs`. */
export const scrubTopSpeed = (durationMs: number): number =>
  Math.max(SCRUB_MIN_TOP_SPEED, durationMs / SCRUB_CROSS_MS);

/** Video time (ms) to move for `sinceLastMs` of real time, `heldMs` into the hold. */
export function scrubStepMs(heldMs: number, sinceLastMs: number, durationMs: number): number {
  const ramp = Math.min(1, Math.max(0, heldMs / SCRUB_RAMP_MS));
  // Eased in (ramp squared): the first second stays near the start speed, so short holds are precise.
  const speed = SCRUB_START_SPEED + (scrubTopSpeed(durationMs) - SCRUB_START_SPEED) * ramp * ramp;
  // A late key repeat (a busy frame) never jumps more than a quarter second's worth.
  return Math.trunc(speed * Math.min(250, Math.max(0, sinceLastMs)));
}
