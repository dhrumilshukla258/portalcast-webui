/* eslint-disable @typescript-eslint/no-explicit-any */
import { progressWriter } from '@/api/progress';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MediaPlayer,
  MediaProvider,
  Captions,
  useMediaRemote,
  type PlayerSrc,
} from '@vidstack/react';
import '@vidstack/react/player/styles/base.css';

import TvChannelList, {
  type TvChannelListRef,
} from '@/components/organisms/channels/TvChannelList';
import EpisodeOverlay, {
  type EpisodeOverlayRef,
} from '@/components/organisms/video/EpisodeOverlay';
import '@/components/organisms/video/VideoPlayerContent.css';

import { BufferingOverlay } from '@/components/molecules/BufferingOverlay';
import ActivityIndicator from '@/components/ui/ActivityIndicator';
import Button from '@/components/ui/Button';
import { SeekOverlay } from '@/components/molecules/SeekOverlay';
import { TopBar } from '@/components/organisms/layout/TopBar';
import { TVControls } from '@/components/organisms/video/TVControls';
import { VODControls } from '@/components/organisms/video/VODControls';
import { useVideoContext } from '@/context/video';
import { useTrackChoice } from '@/context/video/useTrackChoice';
import { PlayPauseFlash } from '@/components/molecules/PlayPauseFlash';
import { useVideoQuality } from '@/hooks/useVideoQuality';
import { bindSubtitleDelay, applySubtitleDelay, getSubtitleDelay } from '@/utils/subtitleDelay';
import { createKeptTracker, onlineSubtitleKey } from '@/utils/subtitleKept';
import { useTVRemoteNavigation } from '@/components/organisms/video/hooks/useTVRemoteNavigation';
import { useTouchGestures } from '@/components/organisms/video/hooks/useTouchGestures';

import { playbackPositionStorage } from '@/utils/playbackPosition';
import { EPISODES, PLAYER } from '@/copy';

const VideoPlayerContent: React.FC = () => {
  const {
    playerRef,
    playerContainerRef,

    controlsVisible,
    cursorVisible,
    useProxy,
    showChannelList,
    showEpisodeList,
    showNextEpisodeButton,
    setShowNextEpisodeButton,
    seekOverlay,
    fitMode,

    streamUrl,
    rawStreamUrl,
    contentType,
    itemId,
    mediaId,
    item,
    seriesItem,
    channels,
    episodes,
    previewChannelInfo,
    channelInfo,
    channelGroups,
    reloadTrigger,
    recovering,
    startsPaused,
    takePlace,
    togglePlay,
    handleWaiting,
    handlePlaying,
    handlePause,
    isTizen,
    streamError,
    tryAgain,

    onProviderChange,
    handleCanPlay,
    initialPlaybackState,
    handleVolumeChange,
    handleTimeUpdate,
    handleError,
    handleEnded,
    handleMouseMove,
    setIsTooltipVisible,
    setControlsVisible,
    setCursorVisible,
    setShowChannelList,
    setShowEpisodeList,
    onChannelSelect,
    onEpisodeSelect,
    playNextEpisode,
    onBack,
    subtitles,
    favorites,
    recentChannels,
    epgData,
  } = useVideoContext();

  const progressId = itemId || mediaId;
  const initialTime = initialPlaybackState?.currentTime;
  const storage = useMemo(() => {
    if (contentType === 'tv') return null;
    return playbackPositionStorage(initialTime, async () => (progressId ? progressWriter.start(String(progressId)) : 0), takePlace);
  }, [contentType, progressId, initialTime, takePlace]);
  const remote = useMediaRemote(playerRef);
  const source = useProxy ? streamUrl || rawStreamUrl : rawStreamUrl || streamUrl;
  const playerKey = JSON.stringify([reloadTrigger, useProxy, source, progressId]);
  useTrackChoice(playerRef, playerKey);

  // Identity of the playing title, as the server keys catalog items (movie stream id /
  // episode id); live is shown but never reported.
  const qualityItemType: 'movie' | 'episode' | null =
    contentType === 'movie' ? 'movie' : contentType === 'series' ? 'episode' : null;
  const qualityItemId: string | null =
    contentType === 'movie'
      ? String(item?.catalogId ?? item?.stream_id ?? item?.id ?? itemId ?? '').replace(/^movie_/, '') || null
      : contentType === 'series'
        ? String(item?.id ?? itemId ?? '') || null
        : null;
  const videoStats = useVideoQuality(playerContainerRef, { itemType: qualityItemType, itemId: qualityItemId }, `${reloadTrigger}-${streamUrl}`);

  // Per-title subtitle timing (utils/subtitleDelay.ts): bind the title and its text tracks,
  // and re-apply while cues load (applying is idempotent).
  useEffect(() => {
    const titleKey = qualityItemType && qualityItemId ? `${qualityItemType}:${qualityItemId}` : null;
    const tracks = () => {
      const list: any = (playerRef.current as any)?.textTracks;
      if (!list) return [];
      return typeof list.toArray === 'function' ? list.toArray() : Array.from(list as ArrayLike<unknown>);
    };
    bindSubtitleDelay(titleKey, tracks as any);
    const t = window.setInterval(applySubtitleDelay, 1500);
    return () => { window.clearInterval(t); bindSubtitleDelay(null, null); };
  }, [qualityItemType, qualityItemId, playerRef, reloadTrigger]);

  // The online subtitle kept on is reported to the server (utils/subtitleKept.ts), which then
  // lists it first for everyone watching this movie or episode. Checked once a second.
  useEffect(() => {
    if (!qualityItemType || !streamUrl) return;
    let token: string | null = null;
    try { token = new URL(streamUrl, window.location.origin).searchParams.get('t'); } catch { token = null; }
    const tracker = createKeptTracker();
    const timer = window.setInterval(() => {
      const player: any = playerRef.current;
      if (!player) return;
      const list: any = player.textTracks;
      const tracks: any[] = !list ? [] : typeof list.toArray === 'function' ? list.toArray() : Array.from(list as ArrayLike<unknown>);
      const showing = tracks.find((tr) => tr?.mode === 'showing');
      const seconds = Number(player.duration);
      tracker.tick({
        key: onlineSubtitleKey(showing?.src),
        playing: player.paused === false,
        durationMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0,
        delayMs: getSubtitleDelay(),
        token,
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [qualityItemType, streamUrl, playerRef]);
  const tvChannelListRef = useRef<TvChannelListRef>(null);
  const episodeOverlayRef = useRef<EpisodeOverlayRef>(null);
  const speedBannerRef = useRef<HTMLDivElement>(null);
  // A click's pause, held a moment in case it becomes a double-click (fullscreen).
  const clickPause = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(clickPause.current), []);

  const { showExitToast } = useTVRemoteNavigation(
    tvChannelListRef,
    episodeOverlayRef,
    remote
  );
  const { handleTouchStart, handleTouchEnd, lastTouchTime } = useTouchGestures(
    playerContainerRef,
    speedBannerRef,
    remote
  );

  // TV Browser unexpected pause / stall recovery listener
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;

    const goOnAfterPause = (event: any) => {
      // The viewer's own pause stays one.
      if (event?.request?.type === 'media-pause-request') return;
      if ((contentType === 'tv' || player.state.started) && (player.state?.waiting || player.waiting)) {
        setTimeout(() => {
          player.play().catch((err: any) => {
            console.error("[TV Recovery] Forced play failed:", err);
          });
        }, 1000);
      }
    };

    // `stalled` can fire many times a second while the network is degraded
    // (e.g. the server briefly rate-limiting us) — nudging play() on every
    // single event re-requests the manifest with no delay, which is itself
    // enough load to keep the network degraded, in a self-sustaining loop.
    // A short cooldown lets the nudge still recover a genuine one-off stall
    // without becoming a retry storm.
    let lastStallNudge = 0;
    const handleStalled = () => {
      const now = Date.now();
      if (now - lastStallNudge < 3000) return;
      lastStallNudge = now;
      if (player.paused && (contentType === 'tv' || player.state.started)) {
        player.play().catch(() => {});
      }
    };

    player.addEventListener('pause', goOnAfterPause);
    player.addEventListener('stalled', handleStalled);

    return () => {
      player.removeEventListener('pause', goOnAfterPause);
      player.removeEventListener('stalled', handleStalled);
    };
  }, [playerKey, contentType, playerRef]);

  const videoSrc = useMemo<PlayerSrc>(() => {
    if (!source) return '';
    const isM3u8 =
      (rawStreamUrl && rawStreamUrl.toLowerCase().includes('m3u8')) ||
      source.toLowerCase().includes('m3u8');
    return {
      src: source,
      type: isM3u8 ? 'application/x-mpegurl' : 'video/mp4',
    } as PlayerSrc;
  }, [source, rawStreamUrl]);

  // The player is there first and gets its link then: in its very first drawing vidstack writes the link into the page as a
  // <source>, and the browser opens the stream by itself beside the player, a second connection at the provider.
  const [drawnKey, setDrawnKey] = useState<typeof playerKey | null>(null);
  useEffect(() => setDrawnKey(playerKey), [playerKey]);

  return (
    <div
      className="h-dvh w-full bg-black"
      data-focusable="true"
      tabIndex={-1}
      style={{ '--video-fit-mode': fitMode } as React.CSSProperties}
    >
      <div
        ref={playerContainerRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          setIsTooltipVisible(false);
          setControlsVisible(false);
          setCursorVisible(false);
        }}
        className={`group relative h-full w-full overflow-hidden ${!cursorVisible && !controlsVisible ? 'cursor-none' : ''}`}
      >
        <MediaPlayer
          key={playerKey}
          className="media-provider h-full w-full"
          title={
            item?.title || seriesItem?.title || channelInfo?.name || 'Video'
          }
          src={drawnKey === playerKey ? videoSrc : ''}
          viewType="video"
          streamType={contentType === 'tv' ? 'live' : 'on-demand'}
          googleCast={{
            autoJoinPolicy: 'origin_scoped' as any,
            language: 'en-US',
          }}
          playsInline
          autoplay={!startsPaused}
          storage={storage}
          load="eager"
          ref={playerRef}
          onProviderChange={onProviderChange}
          onCanPlay={handleCanPlay}
          onAutoPlayFail={() => {
            // Vidstack does not start a video by itself on a device set to
            // less motion. Here somebody asked for it: start it, once.
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches) return;
            // After Vidstack has noted that its own try is over.
            window.setTimeout(() => playerRef.current?.play().catch(() => {}));
          }}
          onVolumeChange={handleVolumeChange}
          onTimeUpdate={handleTimeUpdate}
          onWaiting={handleWaiting}
          onPlaying={handlePlaying}
          onPause={handlePause}
          onError={handleError}
          onEnded={handleEnded}
          onDoubleClick={() => {
            const isTouch = Date.now() - lastTouchTime.current < 500;
            if (isTizen || isTouch) return;
            remote.toggleFullscreen();
          }}
          keyDisabled={true}
        >
          <MediaProvider>
            {item?.subtitles?.map((sub: any, index: number) => (
              <track
                key={index}
                src={sub.url}
                kind="subtitles"
                label={sub.language}
                srcLang={sub.langCode}
                default={index === 0}
              />
            ))}
            {subtitles?.map((sub: any, index: number) => (
              <track
                key={`dynamic-sub-${sub.id}-${index}`}
                src={sub.src}
                kind="subtitles"
                label={sub.label}
                srcLang={sub.srclang}
              />
            ))}
          </MediaProvider>

          {/* Transparent Gesture Overlay to intercept touches on Vidstack media provider. A click
              (a mouse, not a touch: touches have their own gestures) plays or pauses. */}
          <div
            className="absolute inset-0 z-10 touch-none"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onClick={(e) => {
              if (isTizen || Date.now() - lastTouchTime.current < 500) return;
              // Wait a moment: a second click makes it a double-click (fullscreen, on the
              // player above), which must not pause and resume on the way.
              window.clearTimeout(clickPause.current);
              if (e.detail > 1) return;
              clickPause.current = window.setTimeout(() => togglePlay(remote), 250);
            }}
          />

          <Captions
            className={`media-captions pointer-events-none absolute left-0 right-0 z-10 select-none wrap-break-word text-center transition-[bottom] duration-300 ease-in-out ${
              controlsVisible
                ? 'bottom-32 md:bottom-40'
                : 'bottom-10 md:bottom-12'
            }`}
          />

          {/* Outside the fading controls: it shows whether they are up or not. */}
          {contentType !== 'tv' && <PlayPauseFlash />}

          <div
            className={`pointer-events-none absolute inset-0 z-20 transition-opacity duration-300 ${controlsVisible ? 'opacity-100' : 'opacity-0'} ${seekOverlay?.isLeftRight ? 'seek-bar-only' : ''}`}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <TopBar onBack={onBack} stats={videoStats} />

            {contentType === 'tv' ? (
              <TVControls />
            ) : (
              <>
                <SeekOverlay seekOverlay={seekOverlay} />
                <VODControls />
              </>
            )}
          </div>

          {showChannelList &&
            contentType === 'tv' &&
            channels &&
            onChannelSelect && (
              <div onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                <TvChannelList
                  ref={tvChannelListRef}
                  channels={channels}
                  channelGroups={channelGroups || []}
                  onChannelSelect={(item) => {
                    onChannelSelect(item);
                    setShowChannelList(false);
                  }}
                  onBack={() => setShowChannelList(false)}
                  currentItemId={itemId}
                  isOverlay={true}
                  favorites={favorites}
                  recentChannels={recentChannels}
                  epgData={epgData}
                />
              </div>
            )}

          {showEpisodeList &&
            episodes &&
            onEpisodeSelect && (
              <div onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                <EpisodeOverlay
                  ref={episodeOverlayRef}
                  episodes={episodes}
                  onEpisodeSelect={(item) => {
                    onEpisodeSelect(item);
                    setShowEpisodeList(false);
                  }}
                  onBack={() => setShowEpisodeList(false)}
                  currentItemId={item?._episodeCardId || itemId}
                />
              </div>
            )}

          {/* Under the controls: Back and the channel keys work meanwhile. */}
          {recovering && !streamError && (
            <div role="status" className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-6 bg-page/90 text-center">
              <ActivityIndicator className="text-4xl text-accent" />
              <span className="text-lg font-medium text-fg">{recovering}</span>
            </div>
          )}

          {streamError && (
            <div className="absolute inset-0 z-50 flex items-center justify-center bg-black" onDoubleClick={(e) => e.stopPropagation()}>
              <div data-problem role="alert" className="ui-player-float w-[90%] max-w-md space-y-3 rounded-xl border border-line bg-panel/95 p-6 text-center shadow-2xl shadow-black/80">
                <h3 className="text-lg font-bold text-red-500">{PLAYER.problem}</h3>
                <p className="px-2 text-sm font-medium leading-relaxed text-fg-soft">{streamError}</p>
                <div className="flex justify-center gap-4 pt-3">
                  <Button variant="primary" autoFocus onClick={tryAgain}>{PLAYER.tryAgain}</Button>
                  <Button onClick={onBack}>{PLAYER.back}</Button>
                </div>
              </div>
            </div>
          )}

          {previewChannelInfo && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
              <div className="ui-player-float rounded-lg bg-black bg-opacity-75 p-6 shadow-xl">
                <h2 className="text-center text-5xl font-bold text-fg">
                  {previewChannelInfo.number}
                </h2>
                <h3 className="mt-2 text-center text-2xl text-fg-soft">
                  {previewChannelInfo.name}
                </h3>
              </div>
            </div>
          )}

          {showExitToast && (
            <div className="ui-player-float pointer-events-none absolute bottom-20 left-1/2 z-100 -translate-x-1/2 rounded-full border border-line-strong bg-black/90 px-6 py-3 text-fg shadow-xl backdrop-blur-md transition-all duration-300">
              <span className="text-sm font-medium tracking-wide">
                Press BACK again to exit
              </span>
            </div>
          )}

          {showNextEpisodeButton && (
            <div className="absolute bottom-24 right-8 z-90 flex items-center gap-3">
              <button
                data-focusable="true"
                data-control="next-episode"
                onClick={() => {
                  setShowNextEpisodeButton(false);
                  playNextEpisode?.();
                }}
                className="ui-player-float flex items-center gap-2 px-5 py-3 rounded-lg border border-line bg-black/80 text-fg font-semibold shadow-lg backdrop-blur-md hover:bg-interaction transition-all duration-200 outline-hidden focus:ring-2 focus:ring-focus focus:[background:var(--ui-selected-bg)] focus:border-focus"
              >
                <span>{EPISODES.next}</span>
                <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
                  <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" stroke="currentColor" strokeWidth="1" />
                </svg>
              </button>
            </div>
          )}

          <div
            ref={speedBannerRef}
            style={{ display: 'none' }}
            className="absolute top-10 left-1/2 -translate-x-1/2 z-100 pointer-events-none flex items-center gap-2 px-4 py-2 rounded-full border border-yellow-500/30 bg-black/80 shadow-lg backdrop-blur-xs"
          >
            <span className="w-2 h-2 rounded-full bg-yellow-500 animate-pulse"></span>
            <span className="text-yellow-500 text-xs font-bold tracking-wider uppercase">2x Speed Active</span>
          </div>

          <BufferingOverlay />
        </MediaPlayer>
      </div>
    </div>
  );
};

export default VideoPlayerContent;
