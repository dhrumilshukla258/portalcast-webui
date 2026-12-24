// The browser's own tracks: audio and subtitles of its own HLS (iPhone, Safari), and our subtitles while the iPhone
// shows the video in its own full screen, where nothing of the page can be drawn.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { AudioTrackList } from './lists.ts';
import { TextTrack, type TextTrackList } from './textTrack.ts';

interface Lists { readonly audioTracks: AudioTrackList; readonly textTracks: TextTrackList }

export function followNativeTracks(video: HTMLVideoElement, lists: Lists): () => void {
  const stops: (() => void)[] = [];
  const audio = (video as any).audioTracks;
  if (audio) stops.push(followAudio(audio, lists.audioTracks));
  if (video.canPlayType('application/vnd.apple.mpegurl')) stops.push(followText(video, lists.textTracks));
  return () => stops.forEach((stop) => stop());
}

function followAudio(native: any, list: AudioTrackList): () => void {
  const ofItem = (id: string) => list.items.find((item) => item.id === id);
  native.onaddtrack = ({ track }: any) => {
    if (!track.label) return;
    const item = list.add({ id: String(track.id) || `native-audio-${list.length}`, label: track.label, language: track.language, kind: track.kind });
    if (track.enabled) list.show(item);
    list.onPick = (index) => {
      const id = list.items[index]?.id;
      for (const one of Array.from<any>(native)) one.enabled = String(one.id) === id;
    };
  };
  native.onchange = () => {
    const enabled = Array.from<any>(native).find((track) => track.enabled);
    if (enabled) list.show(ofItem(String(enabled.id)));
  };
  return () => { native.onaddtrack = native.onchange = null; };
}

function followText(video: HTMLVideoElement, list: TextTrackList): () => void {
  const own: TextTrack[] = [];
  let natives: { native: globalThis.TextTrack; track: TextTrack }[] = [];
  video.textTracks.onaddtrack = (event) => {
    const native = event.track;
    if (!native || Array.from(video.querySelectorAll('track')).some((element) => element.track === native)) return;
    const track = new TextTrack({
      id: native.id || `native-${native.kind}-${native.language}-${native.label}`,
      kind: native.kind,
      label: native.label ?? '',
      language: native.language,
      isEmbedded: true,
    });
    track.isNative = true;
    track.onMode = (isShowing) => { native.mode = isShowing ? 'showing' : 'disabled'; };
    own.push(track);
    natives.push({ native, track });
    list.add(track);
    if (native.mode === 'showing') track.mode = 'showing';
  };
  // Switched in the browser's own menu.
  video.textTracks.onchange = () => {
    for (const { native, track } of natives) if (track.isNative) track.mode = native.mode === 'showing' ? 'showing' : 'disabled';
  };
  return () => {
    video.textTracks.onaddtrack = video.textTracks.onchange = null;
    natives = [];
    own.forEach((track) => list.remove(track));
  };
}

/** The iPhone's own full screen begins: it gets our subtitles as tracks of the video. Undone when it ends. */
export function lendTracks(video: HTMLVideoElement, list: TextTrackList): () => void {
  const lent = list.items.filter((track) => track.isCaptions && !track.isNative).map((track) => {
    const element = document.createElement('track');
    element.kind = track.kind as HTMLTrackElement['kind'];
    element.label = track.label;
    element.srclang = track.language;
    video.appendChild(element);
    element.track.mode = track.mode === 'showing' ? 'showing' : 'disabled';
    const fill = () => {
      if (element.track.cues?.length) return;
      for (const cue of track.cues) element.track.addCue(new VTTCue(cue.startTime, cue.endTime, cue.text));
    };
    track.addEventListener('cues', fill);
    if (track.mode === 'showing') fill();
    return { element, track, fill };
  });
  const follow = () => {
    for (const { element, track, fill } of lent) {
      track.mode = element.track.mode === 'showing' ? 'showing' : 'disabled';
      if (track.mode === 'showing') fill();
    }
  };
  video.textTracks.addEventListener('change', follow);
  return () => {
    video.textTracks.removeEventListener('change', follow);
    for (const { element, track, fill } of lent) {
      track.removeEventListener('cues', fill);
      element.remove();
    }
  };
}
