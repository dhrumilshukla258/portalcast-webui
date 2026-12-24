// The player's parts for React. What moves with the film (time, seek bar, captions, the marks on the box) is written
// straight to the page.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type HTMLAttributes } from 'react';
import type { MediaPlayerProps, PlayerKit } from '../types.ts';
import { hasPointerEvents, isChrome } from './browser.ts';
import { drawCaptions } from './captions.ts';
import { clockText } from './clock.ts';
import { useMediaState, useOwnPlayer } from './hooks.ts';
import { nameMediaSession } from './mediaSession.ts';
import { OwnPlayer } from './player.ts';
import { PlayerContext } from './context.ts';
import { attachSeekBar } from './seekBar.ts';
import { TextTrack } from './textTrack.ts';
import './player.css';

export const MediaPlayer: PlayerKit['MediaPlayer'] = (props: MediaPlayerProps) => {
  const { children, className, title, onDoubleClick, ref, src, streamType } = props;
  const [player] = useState(() => new OwnPlayer());
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => player, [player]);
  // Before any event of this drawing: a listener is always the newest one.
  useLayoutEffect(() => { player.props = props as unknown as OwnPlayer['props']; });

  // Gone before its <video> leaves the page, so that nothing the empty element says reaches the app.
  useLayoutEffect(() => {
    const element = box.current!;
    player.attach(element);
    const { state } = player;
    const mark = (key: Parameters<typeof state.watch>[0], name: string) => {
      const write = () => (state[key] ? element.setAttribute(name, '') : element.removeAttribute(name));
      write();
      return state.watch(key, write);
    };
    const stops = [mark('started', 'data-started'), mark('autoPlayError', 'data-autoplay-error'), mark('controlsVisible', 'data-controls'), mark('fullscreen', 'data-fullscreen')];
    return () => {
      player.detach();
      stops.forEach((stop) => stop());
    };
  }, [player]);
  const address = src && src.src;
  const type = src && src.type;
  // After `attach` above: also when React runs both a second time (development).
  useEffect(() => { player.setSource(address && type ? { src: address, type } : ''); }, [player, address, type, streamType]);
  useEffect(() => nameMediaSession(title ?? ''), [title]);

  return (
    <PlayerContext value={player}>
      <div
        ref={box}
        className={className}
        onDoubleClick={onDoubleClick}
        role="region"
        tabIndex={0}
        aria-label={`${streamType === 'live' ? 'Live ' : ''}Video Player${title ? ` - ${title}` : ''}`}
        data-media-player=""
        data-view-type="video"
        data-stream-type={streamType}
      >
        {children}
      </div>
    </PlayerContext>
  );
};

const kindOf = (element: HTMLTrackElement): string => element.kind || 'subtitles';

export const MediaProvider: PlayerKit['MediaProvider'] = ({ children }) => {
  const player = useOwnPlayer();
  const isCasting = useMediaState('isCasting');
  const device = useMediaState('castDevice');
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const added = useRef(new Map<string, TextTrack>());

  useEffect(() => {
    if (isCasting) return;
    player.setVideo(video.current);
    return () => player.setVideo(null);
  }, [player, isCasting]);

  // The `<track>`s stand beside the video, not in it: there the browser would load them as well.
  useEffect(() => {
    const now = new Set<string>();
    for (const element of Array.from(box.current!.querySelectorAll<HTMLTrackElement>(':scope > track'))) {
      const kind = kindOf(element);
      const id = `vds-vtt-${kind}-${element.src}`;
      now.add(id);
      if (added.current.has(id)) continue;
      const track = new TextTrack({
        id, kind, src: element.src, label: element.label, language: element.srclang, isDefault: element.default,
        type: element.getAttribute('data-type') ?? undefined,
      });
      added.current.set(id, track);
      player.textTracks.add(track);
    }
    for (const [id, track] of added.current) {
      if (now.has(id)) continue;
      added.current.delete(id);
      player.textTracks.remove(track);
    }
  });
  useEffect(() => {
    const tracks = added.current;
    return () => tracks.clear(); // the player lets go of them itself
  }, [player]);

  return (
    <div ref={box} data-media-provider="">
      {isCasting ? <div className="pc-casting">Google Cast{device ? ` on ${device}` : ''}</div> : <video ref={video} aria-hidden="true" playsInline preload="metadata" />}
      {children}
    </div>
  );
};

export const Captions: PlayerKit['Captions'] = ({ className }) => {
  const player = useOwnPlayer();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => drawCaptions(box.current!, player.state), [player]);
  return <div ref={box} className={className} style={{ pointerEvents: 'none' }} translate="yes" aria-live="off" aria-atomic="true" data-part="captions" data-dir="ltr" />;
};

export const ControlsGroup: PlayerKit['ControlsGroup'] = ({ style, ...rest }) => <div {...rest} style={{ pointerEvents: 'auto', ...style }} />;

export const TimeSlider: PlayerKit['TimeSlider'] = ({ onDragStart, onDragEnd, onDragValueChange, ...rest }) => {
  const player = useOwnPlayer();
  const bar = useRef<HTMLDivElement>(null);
  const told = useRef({ onDragStart, onDragEnd, onDragValueChange });
  useLayoutEffect(() => { told.current = { onDragStart, onDragEnd, onDragValueChange }; });
  useEffect(() => attachSeekBar(bar.current!, player, () => told.current), [player]);
  return <div {...rest} ref={bar} role="slider" aria-label="Seek" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} data-media-time-slider="" />;
};

export const Time: PlayerKit['Time'] = ({ type, remainder }) => {
  const { state } = useOwnPlayer();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current!;
    const write = () => {
      const { currentTime, duration } = state;
      const text = clockText(type === 'duration' ? duration : currentTime, duration, remainder);
      if (element.textContent !== text) element.textContent = text;
    };
    write();
    const stops = [state.watch('currentTime', write), state.watch('duration', write)];
    return () => stops.forEach((stop) => stop());
  }, [state, type, remainder]);
  return <div ref={box} data-type={type} data-remainder={remainder ? '' : undefined} />;
};

/** Pressed as vidstack's buttons are: on letting go of the pointer, on Enter or Space (then it is no click as well). */
function pressed(act: () => void): HTMLAttributes<HTMLButtonElement> {
  return {
    ...(hasPointerEvents ? { onPointerUp: (event) => { if (event.button === 0) act(); } } : { onTouchEnd: act }),
    onKeyDown: (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      act();
    },
  };
}

export const FullscreenButton: PlayerKit['FullscreenButton'] = (props) => {
  const { remote } = useOwnPlayer();
  const isFull = useMediaState('fullscreen');
  return <button type="button" aria-pressed={isFull} {...props} {...pressed(remote.toggleFullscreen)} />;
};

export const GoogleCastButton: PlayerKit['GoogleCastButton'] = (props) => {
  const { remote } = useOwnPlayer();
  const state = useMediaState('remote');
  return <button type="button" aria-label={`Google Cast ${state}`} aria-pressed={state !== 'disconnected'} aria-hidden={!isChrome} {...props} {...pressed(remote.cast)} />;
};
