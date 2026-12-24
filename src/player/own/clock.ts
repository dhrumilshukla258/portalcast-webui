// Seconds in words: for the eye and for a screen reader.
const parts = (seconds: number) => ({
  hours: Math.trunc(seconds / 3600),
  minutes: Math.trunc((seconds % 3600) / 60),
  rest: Math.trunc(seconds % 60),
});
const two = (value: number): string => String(value).padStart(2, '0');

/** 1:02:03, 4:05; without a length: LIVE. */
export function clockText(at: number, duration: number, isRemainder = false): string {
  if (!Number.isFinite(at + duration)) return 'LIVE';
  const { hours, minutes, rest } = parts(isRemainder ? Math.max(0, duration - at) : at);
  return `${isRemainder ? '-' : ''}${hours ? `${hours}:${two(minutes)}` : minutes}:${two(rest)}`;
}

export function spokenTime(seconds: number): string {
  const { hours, minutes, rest } = parts(seconds);
  const said = [hours && `${hours} hour`, minutes && `${minutes} min`, rest && `${rest} sec`].filter(Boolean);
  return said.join(' ') || '0 sec';
}
