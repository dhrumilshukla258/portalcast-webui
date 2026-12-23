/**
 * The active profile's provider settings (GET/POST /api/config, admin only; the server's `Config`, src/types/domain.ts).
 * Every password in it comes back as a placeholder; sending the placeholder back keeps the stored one.
 */
export type Config = {
  hostname: string;
  /** The server stores a number; a form may send text. */
  port: number | string;
  contextPath?: string;
  mac: string;
  deviceId1?: string;
  deviceId2?: string;
  serialNumber?: string;
  stbType: string;
  groups: string[];
  tokens: string[];
  proxy: boolean;
  playCensored: boolean;
  providerType?: 'stalker' | 'xtream' | 'm3u';
  https?: boolean;
  /** M3U profiles: the playlist link, and an optional XMLTV guide link. */
  m3uUrl?: string;
  xmltvUrl?: string;
  username?: string;
  password?: string;
  userAgent?: string;
};

export interface UserRecord {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'user';
  isActive: boolean;
  createdAt: string;
}

export interface CreateUserPayload {
  email: string;
  name: string;
  role: 'admin' | 'user';
  isActive: boolean;
  password?: string;
}

export interface UpdateUserPayload {
  name: string;
  role: 'admin' | 'user';
  isActive: boolean;
  password?: string;
}

export type ContentType = 'channel' | 'movie' | 'series';

export interface Category {
  id: string;
  title: string;
  display_name?: string | null;
  hidden?: boolean;
  count?: number;
  /** Movies / Series (servers from 2026-11-04): what this provider category holds, as set in
   *  Admin for the active profile; null = decided from its titles. */
  holds?: 'movie' | 'series' | 'both' | null;
  /** Its titles of each type (the server's catalog). */
  titles?: { movie: number; series: number };
  /** Whether it is listed under this type now. */
  listed?: boolean;
}

export interface Item {
  id: string;
  name: string;
  display_name?: string | null;
  hidden?: boolean;
  target_category_id?: string | null;
  original_category_id?: string | null;
  guide?: 'channel' | 'gone' | 'none';
}

// --- Which TV guide a channel shows (/api/admin/channel-guides) ---

export interface GuideChannel {
  id: string;
  /** null: not in the provider's list any more. */
  name: string | null;
  group?: string | null;
}

/** Times in seconds. */
export interface GuideProgramme {
  name: string;
  start: number;
  stop: number;
}

export interface ChannelGuide {
  id: string;
  name: string;
  /** "gone": another channel's was chosen, and that one is not in the list any more: it shows none. */
  guide: 'own' | 'none' | 'channel' | 'gone';
  channel: GuideChannel | null;
  /** The running and the next one of the channel's own guide, whatever is chosen for it. */
  programmes: GuideProgramme[];
}

export interface GuideChoice {
  guide: 'own' | 'none' | 'channel';
  channel?: string;
}

export interface ReorderPayload {
  order: Array<{ id: string; sort_order: number }>;
}

export interface UpdateCategoryPayload {
  display_name: string | null;
  hidden: boolean;
  virtual_title?: string;
}

export interface UpdateItemPayload {
  display_name: string | null;
  hidden: boolean;
  target_category_id: string | null;
  original_category_id: string | null;
}

// --- Broken streams (/api/admin/stream-failures) ---

export type StreamFailureStatus = 'active' | 'hidden' | 'all';
export type StreamFailureItemType = 'movie' | 'episode' | 'live';

export interface StreamFailure {
  id: number;
  profileId: number;
  itemType: StreamFailureItemType;
  itemId: string;
  title: string | null;
  category: string | null;
  failureCount: number;
  /** Failures that count toward auto-hide (upstream said "not found"). Older servers omit it. */
  strikes?: number;
  /** Attempts before auto-hide (movies only); null when this row never auto-hides. */
  threshold: number | null;
  lastStatus: number | null;
  lastError: string | null;
  /** Host only — the server never exposes the full upstream URL. */
  upstreamHost: string | null;
  hideable: boolean;
  autoHidden: boolean;
  autoHiddenAt: string | null;
  dismissed: boolean;
  firstFailedAt: string | null;
  lastFailedAt: string | null;
}

export interface StreamFailureList {
  status: StreamFailureStatus;
  items: StreamFailure[];
}

export interface StreamFailureTestResult {
  ok: boolean;
  status: number | null;
  error?: string;
  item: StreamFailure;
}

// ---- Admin > Security (servers from 2026-10-19) ----
export interface SecurityEventRow {
  id: number;
  kind: string;
  ip: string;
  userId: number | null;
  path: string | null;
  detail: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface SecuritySummary {
  hours: number;
  total: number;
  byKind: Record<string, number>;
  topIps: { ip: string; count: number }[];
  bans: { ip: string; until: string; reason: string }[];
  autoBan: { enabled: boolean; afterFailures: number; windowMinutes: number; banMinutes: number; trustedProxiesConfigured: boolean };
}

// ---- Settings (Admin > Settings) ----
export interface ServerSetting {
  key: string;
  group: string;
  label: string;
  help: string | null;
  type: 'string' | 'number' | 'boolean' | 'list';
  env: string | null;
  secret: boolean;
  apply: 'live' | 'restart';
  envWins: boolean;
  min: number | null;
  max: number | null;
  options: string[] | null;
  source: 'admin' | 'environment' | 'default';
  /** Secrets: masked ("••••abcd"), never the real value. */
  value: string | number | boolean | string[];
  isSet: boolean;
}

export interface SettingsResponse {
  settings: ServerSetting[];
  fixed: { key: string; label: string; value: string; help: string }[];
  /** After a save: what the admin has to do now (a new address emptied its password or key). */
  notice?: string;
}

export interface BackgroundJob {
  name: string;
  label: string;
  schedule: string;
  running: boolean;
  queued: boolean;
  lastStart: string | null;
  lastEnd: string | null;
  lastResult: string | null;
  lastError: string | null;
  nextDue: string;
}

// ---- Local libraries (Admin > Libraries) ----
export interface LocalLibrary {
  id: number;
  name: string;
  kind: string;
  /** "jellyfin": read from the connected Jellyfin server (servers from 2026-10-28). */
  source?: 'folders' | 'jellyfin';
  folders: string[];
  enabled: boolean;
  lastScanAt: string | null;
  lastScanSummary: string | null;
  counts: { titles: number; files: number; unmatched: number; missing: number };
}

export interface LibrariesResponse {
  scanning: boolean;
  roots: string[];
  items: LocalLibrary[];
}

export interface FolderListing {
  path: string | null;
  parent: string | null;
  folders: { name: string; path: string; exists?: boolean }[];
}

export interface LibraryTitle {
  id: number;
  kind: 'movie' | 'series';
  name: string;
  year: string | null;
  folder: string;
  matchedTmdbId: number | null;
  locked: boolean;
  missingSince: string | null;
  poster: string | null;
  matchedTitle: string | null;
  matchedYear: string | null;
}

export interface TmdbCandidate {
  tmdbId: number;
  title: string;
  year: string | null;
  poster: string | null;
  overview: string | null;
}

/** A portal title's current match, for "Fix match" on its detail page. */
/** A title merged into another by an admin ("Merge with…", servers from 2026-11-05). */
export interface TitleMerge {
  type: 'movie' | 'series';
  /** The group merged away, and the one it joined. */
  from: string;
  to: string;
  fromName: string;
  toName: string;
  at: string;
}

export interface TitleMerges {
  id: string;
  type: 'movie' | 'series';
  name: string;
  /** This title was merged into another. */
  mergedInto: TitleMerge | null;
  /** Titles merged into this one. */
  mergedHere: TitleMerge[];
}

export interface MergeCandidate {
  id: string;
  name: string;
  year: string | null;
  poster: string | null;
  /** On the NAS (My library). */
  local: boolean;
  group: string;
}

export interface PortalTitleMatch {
  id: string;
  kind: 'movie' | 'series';
  name: string;
  year: string | null;
  tmdbId: number | null;
  imdbId: string | null;
  /** Matched by an admin: no job changes it. */
  locked: boolean;
}
