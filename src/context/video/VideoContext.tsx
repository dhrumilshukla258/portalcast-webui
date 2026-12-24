/* eslint-disable @typescript-eslint/no-explicit-any */
import React, {
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
  type ReactNode,
} from 'react';
import { isTizenDevice, isTvApp } from '@/utils/helpers';
import type { Sound } from '@/utils/playbackPosition';
import type { VideoFitMode } from '@/types';
import {
  VideoContext,
  type VideoContextType,
} from '@/context/video/VideoContextTypes';
import { useAuth } from '@/context/AuthContext';
import { useEpgSync } from '@/context/video/useEpgSync';
import { useHlsRecovery } from '@/context/video/useHlsRecovery';
import { useVideoSeek } from '@/context/video/useVideoSeek';
import { useSubtitles } from '@/context/video/useSubtitles';
import { useCasting } from '@/context/video/useCasting';
import { useProgressTracking } from '@/context/video/useProgressTracking';
import { useDownloadActions } from '@/context/video/useDownloadActions';

// Stable fallback references for optional props below — `receivers || []`
// (etc.) would otherwise create a brand-new array/function on every render
// whenever the prop is undefined, defeating the value-object useMemo below
// even when nothing meaningful changed.
// How long the player overlay stays after the last key: the TV app's values (PlayerViewModel.OVERLAY_HIDE_MS, PlayerScreen CONTROLS_IDLE_MS).
const OVERLAY_HIDE_MS = 4000;
const CONTROLS_ROW_HIDE_MS = 6000;
const EMPTY_RECEIVERS: any[] = [];
const noopRefreshReceivers = () => {};

interface VideoProviderProps {
  children: ReactNode;
  streamUrl?: string | null;
  rawStreamUrl?: string | null;
  itemId?: string | null;
  seasonId?: string | null;
  categoryId?: string | null;
  contentType: 'movie' | 'series' | 'tv';
  mediaId?: string | null;
  item?: any;
  seriesItem?: any;
  channelInfo?: any;
  previewChannelInfo?: any;
  epgData?: any;
  channels?: any[];
  episodes?: any[];
  channelGroups?: any[];
  onNextChannel?: () => void;
  onPrevChannel?: () => void;
  onChannelSelect?: (item: any) => void;
  onEpisodeSelect?: (item: any) => void;
  favorites: string[];
  recentChannels?: string[];
  toggleFavorite: (channel: any) => void;
  initialPlaybackState?: any;
  onEnded?: () => void;
  onBack: () => void;
  onLinkRefused?: (position?: number) => Promise<boolean | 'away'>;
  receivers?: any[];
  isReceiver?: boolean;
  castTo?: (deviceId: string, media: any, state: any) => void;
  refreshReceivers?: () => void;
}

export const VideoProvider: React.FC<VideoProviderProps> = ({
  children,
  streamUrl,
  rawStreamUrl,
  contentType,
  mediaId,
  item,
  seriesItem,
  itemId,
  seasonId,
  categoryId,
  channelInfo,
  previewChannelInfo,
  epgData,
  channels,
  episodes,
  channelGroups,
  onNextChannel,
  onPrevChannel,
  onChannelSelect,
  onEpisodeSelect,
  favorites,
  recentChannels,
  toggleFavorite,
  initialPlaybackState,
  onBack,
  onLinkRefused,
  receivers,
  isReceiver,
  castTo,
    refreshReceivers,
}) => {
  const { user, updatePreferences } = useAuth();
  const isTizen = isTvApp(); // Samsung or LG

  // --- Refs ---
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any | null>(null);
  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cursorTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- App & UI States ---
  const [controlsVisible, setControlsVisible] = useState(true);
  const [cursorVisible, setCursorVisible] = useState(true);
  // Samsung plays the portal's links directly; LG goes through the server like a browser.
  const [useProxy, setUseProxy] = useState(!isTizenDevice());
  const [isTooltipVisible, setIsTooltipVisible] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [showChannelList, setShowChannelList] = useState(false);
  const [showEpisodeList, setShowEpisodeList] = useState(false);

  const [fitMode, setFitMode] = useState<VideoFitMode>(
    (user?.preferences?.videoFitMode as VideoFitMode) || 'contain'
  );

  // The account's (another device may change it), unless a choice made here is still being saved.
  const savedFitMode = user?.preferences?.videoFitMode as VideoFitMode | undefined;
  const fitSaves = useRef(0);
  useEffect(() => {
    if (savedFitMode && fitSaves.current === 0) setFitMode(savedFitMode);
  }, [savedFitMode]);

  const [isSettingsMenuOpen, setIsSettingsMenuOpen] = useState(false);
  const settingsOpenRef = useRef(false);
  settingsOpenRef.current = isSettingsMenuOpen;
  const [activeSettingsMenu, setActiveSettingsMenu] = useState<
    'main' | 'quality' | 'audio' | 'subtitles' | 'add-subtitle' | 'cast' | 'external' | 'version'
  >('main');

  // --- Live TV States ---
  const [liveTime, setLiveTime] = useState('');
  const { currentProgram, nextProgram, programProgress } = useEpgSync(
    contentType,
    channelInfo,
    epgData
  );

  const isFavorite = channelInfo ? favorites.includes(channelInfo.id) : false;
  // Always true now since we use Vidstack's native menus which auto-populate
  const showSettingsButton = true;

  // --- Live Time Update ---
  useEffect(() => {
    if (contentType !== 'tv') return;
    const updateLiveTime = () => {
      const now = new Date();
      setLiveTime(
        `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      );
    };
    updateLiveTime();
    const interval = setInterval(updateLiveTime, 1000);
    return () => clearInterval(interval);
  }, [contentType]);

  const {
    reloadTrigger,
    setReloadTrigger,
    recovering,
    startsPaused,
    isReplaced,
    away,
    takePlace,
    togglePlay,
    handleWaiting,
    handlePlaying,
    handlePause,
    handleOpened,
    isPlaying,
    streamError,
    tryAgain,
    resetRecoveryState,
    retry,
    onProviderChange,
    handleError,
    handleLiveEnded,
  } = useHlsRecovery(contentType, streamUrl, itemId, playerRef, onLinkRefused);

  const {
    subtitles,
    onlineSubtitleResults,
    subtitleSearchLoading,
    searchOnlineSubtitles,
    addOnlineSubtitle,
    addLocalSubtitleFile,
    clearSubtitleSearch,
  } = useSubtitles(streamUrl, rawStreamUrl, contentType, item, seriesItem);

  const {
    showNextEpisodeButton,
    setShowNextEpisodeButton,
    saveProgress,
    handleTimeUpdate: trackProgress,
    handleEnded: finishTitle,
    playNextEpisode,
    playPrevEpisode,
  } = useProgressTracking({
    playerRef,
    contentType,
    mediaId,
    itemId,
    seasonId,
    categoryId,
    item,
    seriesItem,
    rawStreamUrl,
    episodes,
    onEpisodeSelect,
    onBack,
    streamUrl,
    resetRecoveryState,
    positionChosen: initialPlaybackState?.currentTime !== undefined,
  });

  const handleTimeUpdate = useCallback(() => {
    if (isPlaying()) retry.plays();
    trackProgress();
  }, [isPlaying, retry, trackProgress]);
  // Live TV has no end, but a channel's past programme has.
  const isEndless = contentType === 'tv' && !/[?&]end_time=/.test(streamUrl ?? '');
  const handleEnded = isEndless ? handleLiveEnded : finishTitle;

  const { copied, handleCopyLink, handleDownload } = useDownloadActions({
    item,
    itemId,
    rawStreamUrl,
    contentType,
    seriesItem,
  });

  // --- Controls & Cursor Visibility ---
  const showControlsAndCursor = useCallback(() => {
    setControlsVisible(true);
    setCursorVisible(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    if (cursorTimeoutRef.current) clearTimeout(cursorTimeoutRef.current);
    // As the TV app: the overlay hides after OVERLAY_HIDE_MS; while a button of the control row
    // (not the seek bar) has the remote's focus, after CONTROLS_ROW_HIDE_MS.
    const rowFocused = playerContainerRef.current?.querySelector('.focused[data-control]');
    const hideMs = rowFocused && rowFocused.getAttribute('data-control') !== 'seekbar' ? CONTROLS_ROW_HIDE_MS : OVERLAY_HIDE_MS;
    controlsTimeoutRef.current = setTimeout(
      // The settings panel lives in the controls: they stay while it is open.
      () => { if (!settingsOpenRef.current) setControlsVisible(false); },
      hideMs
    );
    cursorTimeoutRef.current = setTimeout(() => setCursorVisible(false), hideMs);
  }, []);

  // Closing the settings panel starts the usual 4 s before the controls hide again.
  useEffect(() => {
    if (!isSettingsMenuOpen) showControlsAndCursor();
  }, [isSettingsMenuOpen, showControlsAndCursor]);

  useEffect(() => {
    showControlsAndCursor();
    return () => {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
      if (cursorTimeoutRef.current) clearTimeout(cursorTimeoutRef.current);
    };
  }, [showControlsAndCursor]);

  const { seekOverlay, handleSkipButtonClick, seekBy, scrubHeld, scrubRelease } = useVideoSeek(
    playerRef,
    showControlsAndCursor,
    setControlsVisible,
    away
  );

  // --- Actions ---
  const cycleFitMode = useCallback(() => {
    const FIT_MODES: VideoFitMode[] = ['contain', 'cover', 'fill'];
    const next = FIT_MODES[(FIT_MODES.indexOf(fitMode) + 1) % FIT_MODES.length];
    setFitMode(next);
    fitSaves.current += 1;
    void updatePreferences({ videoFitMode: next }).finally(() => { fitSaves.current -= 1; });
  }, [fitMode, updatePreferences]);

  const toggleSettingsMenu = useCallback(() => {
    setIsSettingsMenuOpen((prev) => !prev);
    if (!isSettingsMenuOpen) setActiveSettingsMenu('main');
  }, [isSettingsMenuOpen]);

  const { handleCast } = useCasting(
    playerRef,
    item,
    previewChannelInfo,
    channelInfo,
    streamUrl,
    rawStreamUrl,
    contentType,
    castTo,
    setIsSettingsMenuOpen
  );

  const toggleChannelList = useCallback(() => {
    showControlsAndCursor();
    if (controlsVisible) setShowChannelList(true);
  }, [controlsVisible, showControlsAndCursor]);

  // The sound a video starts with: as last set on this page, else a cast's, else the account's. One function for
  // good, so that the player's storage (VideoPlayerContent) stays the same one while the account changes.
  const setHereRef = useRef<Sound>({});
  useEffect(() => { setHereRef.current = {}; }, [initialPlaybackState]);
  const soundRef = useRef<() => Sound>(() => ({}));
  soundRef.current = () => ({
    volume: setHereRef.current.volume ?? initialPlaybackState?.volume ?? user?.preferences?.volume,
    muted: setHereRef.current.muted ?? initialPlaybackState?.muted ?? user?.preferences?.muted,
  });
  const sound = useCallback(() => soundRef.current(), []);

  const handleCanPlay = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    handleOpened();
    const { volume, muted } = sound();
    if (volume !== undefined) player.volume = volume;
    if (muted !== undefined) player.muted = muted;
  }, [handleOpened, sound]);

  // Persist volume/mute changes per-user so they carry over to the next
  // title played, mirroring the videoFitMode preference sync below. Debounced
  // since dragging the volume slider fires this on every step.
  const volumeSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const handleVolumeChange = useCallback(
    (e: any) => {
      const { volume, muted } = e?.detail ?? {};
      if (volume === undefined) return;
      setHereRef.current = { volume, muted };
      if (!user) return;
      if (
        user.preferences?.volume === volume &&
        user.preferences?.muted === muted
      )
        return;
      if (volumeSyncTimeoutRef.current)
        clearTimeout(volumeSyncTimeoutRef.current);
      volumeSyncTimeoutRef.current = setTimeout(() => {
        updatePreferences({ volume, muted });
      }, 500);
    },
    [user, updatePreferences]
  );

  useEffect(() => {
    return () => {
      if (volumeSyncTimeoutRef.current)
        clearTimeout(volumeSyncTimeoutRef.current);
    };
  }, []);

  const handleProxyToggle = useCallback(
    (newProxyState: boolean) => {
      saveProgress();
      setUseProxy(newProxyState);
      retry.reset();
      retry.begin(true);
      setReloadTrigger((prev) => prev + 1);
    },
    [saveProgress, retry, setReloadTrigger]
  );

  useEffect(() => {
    if (previewChannelInfo) showControlsAndCursor();
  }, [previewChannelInfo, showControlsAndCursor]);

  // Note: Only the essential non-video states are passed here.
  // Make sure your `VideoContextTypes.ts` matches the cleaned up version provided in the previous step!
  //
  // Memoized — this provider's own state changes legitimately produce a new
  // value (that's correct: consumers that read that field need to
  // re-render). What this guards against is a *parent* re-render (e.g. the
  // search box in App.tsx re-rendering TVPortal while a video plays) forcing
  // every context consumer to re-render even though nothing here actually
  // changed. All state setters (setControlsVisible etc.) are omitted from
  // the deps array since React guarantees their identity is stable across
  // renders; refs (playerRef etc.) are omitted for the same reason.
  const value: VideoContextType = useMemo(
    () => ({
      playerRef,
      playerContainerRef,
      settingsMenuRef,

      controlsVisible,
      cursorVisible,
      copied,
      useProxy,
      isTooltipVisible,
      focusedIndex,
      showChannelList,
      showEpisodeList,
      seekOverlay,
      fitMode,
      isSettingsMenuOpen,
      activeSettingsMenu,
      showSettingsButton,
      showNextEpisodeButton,

      currentProgram,
      nextProgram,
      programProgress,
      liveTime,
      isFavorite,
      reloadTrigger,
      recovering,
      startsPaused,
      isReplaced,
      takePlace,
      sound,
      togglePlay,
      handleWaiting,
      handlePlaying,
      handlePause,
      isTizen,
      streamError,
      tryAgain,

      streamUrl,
      rawStreamUrl,
      itemId,
      subtitles,
      onlineSubtitleResults,
      subtitleSearchLoading,
      contentType,
      mediaId,
      item,
      seriesItem,
      channelInfo,
      previewChannelInfo,
      epgData,
      channels,
      episodes,
      initialPlaybackState,
      channelGroups,
      favorites,
      recentChannels,
      receivers: receivers || EMPTY_RECEIVERS,
      isReceiver: isReceiver || false,
      refreshReceivers: refreshReceivers || noopRefreshReceivers,

      onBack,
      toggleFavorite,
      onNextChannel,
      onPrevChannel,
      onChannelSelect,
      onEpisodeSelect,
      playNextEpisode,
      playPrevEpisode,

      handleSkipButtonClick,
      seekBy,
      scrubHeld,
      scrubRelease,
      setControlsVisible,
      setCursorVisible,
      setIsTooltipVisible,
      setFocusedIndex,
      setShowChannelList,
      setShowEpisodeList,
      setShowNextEpisodeButton,
      showControlsAndCursor,
      cycleFitMode,
      toggleSettingsMenu,
      setActiveSettingsMenu,
      setIsSettingsMenuOpen,
      handleCopyLink,
      handleDownload,
      searchOnlineSubtitles,
      addOnlineSubtitle,
      addLocalSubtitleFile,
      clearSubtitleSearch,
      setUseProxy: handleProxyToggle,
      handleCast,
      onProviderChange,
      handleCanPlay,
      handleVolumeChange,
      handleTimeUpdate,
      handleError,
      handleEnded,
      toggleChannelList,
      handleVideoClick: showControlsAndCursor,
      handleMouseMove: showControlsAndCursor,
    }),
    [
      controlsVisible,
      cursorVisible,
      copied,
      useProxy,
      isTooltipVisible,
      focusedIndex,
      showChannelList,
      showEpisodeList,
      seekOverlay,
      fitMode,
      isSettingsMenuOpen,
      activeSettingsMenu,
      showSettingsButton,
      showNextEpisodeButton,
      currentProgram,
      nextProgram,
      programProgress,
      liveTime,
      isFavorite,
      reloadTrigger,
      recovering,
      startsPaused,
      isReplaced,
      takePlace,
      sound,
      togglePlay,
      handleWaiting,
      handlePlaying,
      handlePause,
      isTizen,
      streamError,
      tryAgain,
      streamUrl,
      rawStreamUrl,
      itemId,
      subtitles,
      onlineSubtitleResults,
      subtitleSearchLoading,
      contentType,
      mediaId,
      item,
      seriesItem,
      channelInfo,
      previewChannelInfo,
      epgData,
      channels,
      episodes,
      initialPlaybackState,
      channelGroups,
      favorites,
      recentChannels,
      receivers,
      isReceiver,
      refreshReceivers,
      onBack,
      toggleFavorite,
      onNextChannel,
      onPrevChannel,
      onChannelSelect,
      onEpisodeSelect,
      playNextEpisode,
      playPrevEpisode,
      handleSkipButtonClick,
      seekBy,
      scrubHeld,
      scrubRelease,
      showControlsAndCursor,
      cycleFitMode,
      toggleSettingsMenu,
      handleCopyLink,
      handleDownload,
      searchOnlineSubtitles,
      addOnlineSubtitle,
      addLocalSubtitleFile,
      clearSubtitleSearch,
      handleProxyToggle,
      handleCast,
      onProviderChange,
      handleCanPlay,
      handleVolumeChange,
      handleTimeUpdate,
      handleError,
      handleEnded,
      toggleChannelList,
    ]
  );

  return (
    <VideoContext.Provider value={value}>{children}</VideoContext.Provider>
  );
};
