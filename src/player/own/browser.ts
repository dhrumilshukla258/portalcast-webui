// What this browser is and can play.
/* eslint-disable @typescript-eslint/no-explicit-any */
const page = window as any;
const agent = navigator.userAgent.toLowerCase();

export const isIos = /iphone|ipad|ipod|crios|fxios/.test(agent);
export const isSafari = !!page.safari || isIos;
export const isChrome = !!page.chrome;
export const hasPointerEvents = 'PointerEvent' in window;
export const wantsLessMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const isHls = (type: string): boolean => /mpegurl/i.test(type);

/** hls.js needs Media Source (iPhones have only the browser's own HLS, newer ones ManagedMediaSource). */
export function canUseHlsJs(): boolean {
  const source = page.ManagedMediaSource ?? page.MediaSource ?? page.WebKitMediaSource;
  const buffer = page.SourceBuffer ?? page.WebKitSourceBuffer;
  return !!source?.isTypeSupported?.('video/mp4; codecs="avc1.42E01E,mp4a.40.2"')
    && (!buffer || (typeof buffer.prototype?.appendBuffer === 'function' && typeof buffer.prototype.remove === 'function'));
}
