/** A track of the file as the server's probe (GET /api/media/info; ffprobe, or Jellyfin's own list) gives it. */
export interface SubtitleProbeTrack {
  index: number;
  codec_name: string;
  codec_type: string;
  language?: string;
  title?: string;
}

/** A subtitle file beside a library file, as a WebVTT link on this server (servers from 2026-10-29). */
export interface ExternalSubtitle {
  label: string;
  language?: string;
  forced?: boolean;
  url: string;
}

/** The file's tracks. A failed probe answers `{ error }` with 400 or 500, which `probeStreamSubtitles` turns into null. */
export interface SubtitleProbeResponse {
  duration: number;
  videoCodec: string;
  audio: SubtitleProbeTrack[];
  subtitles: SubtitleProbeTrack[];
  /** Only for a library file (folder or Jellyfin). */
  external?: ExternalSubtitle[];
}

export interface MappedSubtitleTrack {
  src: string;
  label: string;
  srclang: string;
  id: number | string;
}

export interface OnlineSubtitleResult {
  /** The server's own id of the result ("jfsub:..." for Jellyfin's). */
  id: string;
  /** OpenSubtitles file id (0 for other sources); older servers only know this. */
  fileId: number;
  /** "os:<fileId>" | "subdl:<path>" (servers from 2026-10-19). */
  downloadId: string;
  source: 'opensubtitles' | 'subdl' | 'gestdown' | 'jellyfin';
  /** Made for exactly the file playing (servers from 2026-10-29). */
  exactMatch?: boolean;
  /** Viewers who kept it on for this very movie or episode (servers from 2026-11-04): listed first. */
  kept?: number;
  /** The timing they used, in ms (+ later): applied when this viewer has none of their own. */
  keptDelayMs?: number;
  language: string;
  releaseName: string;
  downloadCount: number;
}

/** GET /api/v2/subtitles/search. A refused or failed search answers `{ error }` (400) or `{ success: false, error }` (500). */
export interface OnlineSubtitleSearchResponse {
  success?: boolean;
  error?: string;
  results?: OnlineSubtitleResult[];
}

export interface OpenSubtitlesLinkStatus {
  linked: boolean;
  username: string | null;
}
