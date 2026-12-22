/** An audio or subtitle track, as far as finding the same one in another file needs it. */
export interface Track {
  label?: string;
  language?: string;
}

type Kind = 'audio' | 'captions';
/** What the viewer picked while this player is open; null: subtitles off. */
let picked: Partial<Record<Kind, Track | null>> = {};

export const noteTrack = (kind: Kind, track: Track | null): void => {
  picked[kind] = track && { label: track.label, language: track.language };
};
/** undefined: nothing was picked, the file decides. */
export const pickedTrack = (kind: Kind): Track | null | undefined => picked[kind];
export const forgetTracks = (): void => { picked = {}; };

/** The track that is `want` in another file: the same name and language, else the same language. */
export function sameTrack<T extends Track>(tracks: T[], want: Track): T | undefined {
  const language = want.language && want.language !== 'und' ? want.language : undefined;
  return tracks.find((t) => t.label === want.label && t.language === want.language)
    ?? (language ? tracks.find((t) => t.language === language) : undefined);
}

/** Subtitles the viewer added (a search result, a file), by the ids useSubtitles gives them. */
const isAdded = (track: { id?: unknown }): boolean => /^(sub|local)_/.test(String(track.id));
/** The tracks to list: a file's own, and what was added to the same title. `own` null: not known yet. */
export function subtitlesOf<T extends { id?: unknown }>(shown: T[], sameTitle: boolean, own: T[] | null): T[] {
  if (!own) return sameTitle ? shown : [];
  return [...own, ...(sameTitle ? shown.filter(isAdded) : [])];
}
