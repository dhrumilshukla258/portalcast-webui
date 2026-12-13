// Only library tokens identify a seekable file. A Jellyfin web playlist and its
// original file share one library token; the playlist remains the fallback.
export function libraryFile(source: string, apiBase: string) {
  try {
    const url = new URL(source, apiBase);
    const api = new URL(apiBase);
    const token = url.searchParams.get('t');
    if (!token || url.origin !== api.origin || url.username || url.password) return null;
    const file = `${api.pathname}/local/stream`;
    const jellyfin = url.pathname === `${api.pathname}/local/jf/master.m3u8`;
    if (!jellyfin && (url.pathname !== file || url.searchParams.has('m3u8'))) return null;
    const direct = new URL(file, api);
    direct.searchParams.set('t', token);
    return { token, url: jellyfin ? direct.href : url.href, jellyfin };
  } catch {
    return null;
  }
}

export type AudioTrack = { codec?: string; codec_name?: string };

// The file listing and the saved-position probe use different spellings.
// A browser-playable alternate track should not disappear behind a single-track remux.
export function dolbyTrack(tracks: AudioTrack[] | undefined): 'ac-3' | 'ec-3' | null {
  if (!Array.isArray(tracks) || tracks.length !== 1) return null;
  const codec = tracks[0]?.codec ?? tracks[0]?.codec_name;
  switch (codec?.toLowerCase()) {
    case 'ac3': case 'ac-3': return 'ac-3';
    case 'eac3': case 'ec-3': return 'ec-3';
    default: return null;
  }
}
