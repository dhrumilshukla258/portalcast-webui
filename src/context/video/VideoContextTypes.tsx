/* eslint-disable @typescript-eslint/no-explicit-any */
import { createContext, type RefObject } from 'react';
import type { VideoFitMode, SeekOverlayData } from '@/types';
import type { MediaProviderAdapter } from '@/player/types';
import type { Sound } from '@/utils/playbackPosition';

export interface VideoContextType {
  // --- Refs ---
  playerRef: RefObject<any>;
  playerContainerRef: RefObject<HTMLDivElement | null>;
  settingsMenuRef: RefObject<HTMLDivElement | null>;

  useProxy: boolean;

  // --- UI States ---
  controlsVisible: boolean;
  cursorVisible: boolean;
  copied: boolean;
  isTooltipVisible: boolean;
  focusedIndex: number | null;
  showChannelList: boolean;
  showEpisodeList: boolean;
  seekOverlay: SeekOverlayData | null;
  fitMode: VideoFitMode;
  isSettingsMenuOpen: boolean;
  activeSettingsMenu: 'main' | 'quality' | 'audio' | 'subtitles' | 'add-subtitle' | 'cast' | 'external' | 'version';
  showSettingsButton: boolean;
  showNextEpisodeButton: boolean;

  // --- Live TV States ---
  currentProgram: any | null;
  nextProgram: any | null;
  programProgress: number;
  liveTime: string;
  isFavorite: boolean;

  // --- System States ---
  reloadTrigger: number;
  /** What is said while a stream that stopped is opened again. */
  recovering: string | null;
  /** It was paused when it failed. */
  startsPaused: boolean;
  /** The player is dead or not open yet; play, pause and seek count for the one that comes. */
  isReplaced: boolean;
  takePlace: () => number | null;
  /** The volume and mute a video starts with. */
  sound: () => Sound;
  togglePlay: (remote: { togglePaused: () => void }) => void;
  handleWaiting: () => void;
  handlePlaying: () => void;
  handlePause: (event: unknown) => void;
  isTizen: boolean;
  /** Why it gave up; the panel offers `tryAgain`. */
  streamError: string | null;
  tryAgain: () => void;

  // --- Data / Props ---
  streamUrl?: string | null;
  rawStreamUrl?: string | null;
  itemId?: string | null;
  subtitles?: any[];
  onlineSubtitleResults?: any[];
  subtitleSearchLoading?: boolean;
  contentType: 'movie' | 'series' | 'tv';
  mediaId?: string | null;
  item?: any;
  seriesItem?: any;
  channelInfo?: any;
  previewChannelInfo?: any;
  epgData?: any;
  channels?: any[];
  episodes?: any[];
  initialPlaybackState?: any;
  channelGroups?: any[];
  favorites: string[];
  recentChannels?: string[];
  receivers: any[];
  isReceiver: boolean;
  refreshReceivers: () => void;

  // --- Actions / App Functions ---
  onBack: () => void;
  toggleFavorite: (channel: any) => void;
  onNextChannel?: () => void;
  onPrevChannel?: () => void;
  onChannelSelect?: (item: any) => void;
  onEpisodeSelect?: (item: any) => void;
  playNextEpisode?: () => void;
  playPrevEpisode?: () => void;

  toggleSettingsMenu: () => void;
  toggleChannelList: () => void;

  setControlsVisible: (v: boolean) => void;
  setCursorVisible: (v: boolean) => void;
  setIsTooltipVisible: (v: boolean) => void;
  setFocusedIndex: (i: number | null) => void;
  setShowChannelList: (v: boolean) => void;
  setShowEpisodeList: (v: boolean) => void;
  setShowNextEpisodeButton: (v: boolean) => void;
  showControlsAndCursor: () => void;
  cycleFitMode: () => void;
  setActiveSettingsMenu: (
    menu: 'main' | 'quality' | 'audio' | 'subtitles' | 'add-subtitle' | 'cast' | 'external' | 'version'
  ) => void;
  setIsSettingsMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setUseProxy: (v: boolean) => void;
  handleSkipButtonClick: (seconds: number, isLeftRight?: boolean) => void;
  // TV remote seek, as the TV app: a press jumps 10 s; held, the bar moves and one seek is made on release.
  seekBy: (direction: 1 | -1) => void;
  scrubHeld: (direction: 1 | -1) => void;
  scrubRelease: () => boolean;

  // --- Vidstack Native Event Handlers ---
  handleCanPlay: () => void;
  handleVolumeChange: (e?: any) => void;
  handleTimeUpdate: (e?: any) => void;
  handleError: (e: any) => void;
  handleEnded: () => void;
  handleVideoClick: () => void;
  handleMouseMove: () => void;
  onProviderChange: (provider: MediaProviderAdapter | null) => void;
  handleCast: (deviceId: string) => void;
  handleCopyLink: () => void;
  handleDownload: () => void;
  searchOnlineSubtitles: (query?: string | import('./useSubtitles').SubtitleQuery) => Promise<any[]>;
  addOnlineSubtitle: (result: { fileId: number; language: string; releaseName: string }) => string;
  addLocalSubtitleFile: (file: File) => Promise<void>;
  clearSubtitleSearch: () => void;
}

// Create and export the Context
export const VideoContext = createContext<VideoContextType | undefined>(
  undefined
);
