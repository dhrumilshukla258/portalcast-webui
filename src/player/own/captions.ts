// Draws the cues of the shown track into the captions box. Their look is the app's own CSS ([data-part='cue']).
import { cueNodes } from './cueText.ts';
import type { Cue } from './cues.ts';
import type { PlayerState } from './state.ts';

export function drawCaptions(box: HTMLElement, state: PlayerState): () => void {
  const drawn = new Map<Cue, HTMLElement>();
  let cues: Cue[] | null = null;

  const draw = () => {
    const track = state.textTrack;
    const isHidden = !track || track.isNative || state.remote === 'connected';
    const time = state.time;
    if (cues !== (isHidden ? null : track.cues)) {
      cues = isHidden ? null : track.cues;
      box.setAttribute('aria-hidden', String(isHidden));
      for (const element of drawn.values()) element.remove();
      drawn.clear();
    }
    for (const [cue, element] of drawn) {
      if (time >= cue.startTime && time <= cue.endTime) continue;
      element.remove();
      drawn.delete(cue);
    }
    // Asked anew each time: the delay setting moves the times of the cues themselves.
    for (const cue of cues ?? []) {
      if (time < cue.startTime || time > cue.endTime || drawn.has(cue)) continue;
      const element = elementOf(cue);
      drawn.set(cue, element);
      box.appendChild(element);
    }
  };

  box.setAttribute('aria-hidden', 'true');
  let stopTrack = () => {};
  const follow = () => {
    stopTrack();
    const track = state.textTrack;
    track?.addEventListener('cues', draw);
    stopTrack = () => track?.removeEventListener('cues', draw);
    draw();
  };
  follow();
  const stops = [state.watch('time', draw), state.watch('textTrack', follow), state.watch('remote', draw)];
  return () => {
    stops.forEach((stop) => stop());
    stopTrack();
    drawn.clear();
    box.textContent = '';
  };
}

function elementOf(cue: Cue): HTMLElement {
  const outer = document.createElement('div');
  outer.setAttribute('data-part', 'cue-display');
  for (const [name, value] of Object.entries(cue.style ?? {})) outer.style.setProperty(name, value);
  const inner = document.createElement('div');
  inner.setAttribute('data-part', 'cue');
  if (cue.id) inner.setAttribute('data-id', cue.id);
  inner.appendChild(cueNodes(cue.text));
  outer.appendChild(inner);
  return outer;
}
