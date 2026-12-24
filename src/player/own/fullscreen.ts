// Full screen: the whole player where the browser lets a page do that, else the iPhone's own for the video.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { TextTrackList } from './textTrack.ts';
import { lendTracks } from './nativeTracks.ts';

const page = document as any;
const canBoxFill = (): boolean => !!(page.fullscreenEnabled || page.webkitFullscreenEnabled);
const filling = (): Element | null => page.fullscreenElement ?? page.webkitFullscreenElement ?? null;

export class Fullscreen {
  #box: HTMLElement;
  #video: () => any;
  #stops: (() => void)[] = [];

  constructor(box: HTMLElement, video: () => HTMLVideoElement | null, onChange: (isFull: boolean) => void) {
    this.#box = box;
    this.#video = video;
    let isFull = false;
    const changed = () => {
      if ((filling() === box) === isFull) return;
      isFull = !isFull;
      onChange(isFull);
    };
    for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
      document.addEventListener(type, changed);
      this.#stops.push(() => document.removeEventListener(type, changed));
    }
  }

  /** iPhone: the video tells it itself. */
  static followVideo(video: HTMLVideoElement, tracks: TextTrackList, onChange: (isFull: boolean) => void): () => void {
    let takeBack: (() => void) | null = null;
    const changed = () => {
      const isFull = (video as any).webkitPresentationMode === 'fullscreen';
      if (isFull === !!takeBack) return;
      if (isFull) takeBack = lendTracks(video, tracks);
      else {
        takeBack?.();
        takeBack = null;
      }
      onChange(isFull);
    };
    video.addEventListener('webkitpresentationmodechanged', changed);
    return () => {
      video.removeEventListener('webkitpresentationmodechanged', changed);
      takeBack?.();
    };
  }

  async enter(): Promise<void> {
    if (canBoxFill()) {
      const box = this.#box as any;
      if (filling() !== box) await (box.requestFullscreen ?? box.webkitRequestFullscreen).call(box);
    } else this.#video()?.webkitSetPresentationMode?.('fullscreen');
  }

  async exit(): Promise<void> {
    if (canBoxFill()) {
      if (filling() === this.#box) await (page.exitFullscreen ?? page.webkitExitFullscreen).call(page);
    } else this.#video()?.webkitSetPresentationMode?.('inline');
  }

  close(): void {
    this.#stops.splice(0).forEach((stop) => stop());
    this.exit().catch(() => {});
  }
}
