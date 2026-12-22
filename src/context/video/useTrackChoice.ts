/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, type RefObject } from 'react';
import { forgetTracks, pickedTrack, sameTrack } from '@/utils/trackChoice';

/** After vidstack has picked the file's default track (300 ms after the last one came). */
const SETTLE_MS = 400;

/** The audio and subtitles picked go on in the next episode, and when the same file is opened again. */
export function useTrackChoice(playerRef: RefObject<any>, playerKey: string) {
  useEffect(() => {
    const player = playerRef.current;
    const audio = player?.audioTracks;
    const text = player?.textTracks;
    if (!audio || !text) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const wantAudio = pickedTrack('audio');
      const same: any = wantAudio && sameTrack(audio.toArray(), wantAudio);
      if (same && !same.selected) same.selected = true;
      const wantText = pickedTrack('captions');
      if (wantText === undefined) return;
      const shown = text.selected;
      const wanted: any = wantText && sameTrack(text.toArray().filter((t: any) => t.kind === 'subtitles' || t.kind === 'captions'), wantText);
      if (wanted && wanted !== shown) wanted.mode = 'showing';
      else if (wantText === null && shown) shown.mode = 'disabled';
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(apply, SETTLE_MS);
    };
    audio.addEventListener('add', later);
    text.addEventListener('add', later);
    later();
    return () => {
      clearTimeout(timer);
      audio.removeEventListener('add', later);
      text.removeEventListener('add', later);
    };
  }, [playerRef, playerKey]);
  useEffect(() => forgetTracks, []);
}
