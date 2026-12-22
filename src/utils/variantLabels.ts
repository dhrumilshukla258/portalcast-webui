/**
 * A version's label split for display: the language part large, the tags as chips. The same
 * rule as the TV app's VariantLabels.kt (cases in tests/shared-cases/variant-labels.json, run by
 * both apps' tests):
 *
 * - "Hindi (+ English Subtitles) 4K HDR" -> "Hindi" + [English subs, 4K, HDR]
 * - "Original Audio (English Subtitles)" -> "Original Audio" + [English subs]
 * - "4K HDR" -> "4K HDR", no chips (nothing else to show large)
 *
 * The quality list mirrors the server's QUALITY_TAGS (content/titleClean.ts).
 */
export type VariantChipKind = 'quality' | 'subtitles';
export interface VariantChip {
  text: string;
  kind: VariantChipKind;
}
export interface VariantLabelParts {
  primary: string;
  chips: VariantChip[];
}

const SUBTITLES = /\(\s*(?:\+\s*)?([^()]*?)\s+Subtitles\s*\)/i;

// Regex source text, longest first (the first listed wins among equals), so "HDR10+" is
// tried before "HDR". Sorted by hand with the index: Array.sort is not stable on Chromium 68.
const QUALITY_TOKENS = [
  'Dual\\s*Audio', 'Dubbed', 'Dubb?', 'Multi', 'TriAudio', '4K', 'UHD', 'FHD', 'HD', 'SD', 'SDR', 'HDR',
  'HDRip', 'HDTV', 'HDCAM', 'BluRay', 'Blu-?Ray', 'BRRip', 'WEBRip', 'WEB-?DL', 'DVDRip', 'DVD-?Rip',
  'CAM', 'HDTS', 'TS', 'PDVD', 'HDR10\\+?', 'HLG', 'Dolby\\s*Vision', 'DV', '480p', '576p', '720p', '1080p', '1440p', '2160p', 'CC',
]
  .map((token, i) => ({ token, i }))
  .sort((a, b) => b.token.length - a.token.length || a.i - b.i)
  .map((x) => x.token);

const TRAILING_QUALITY = new RegExp('(?:^|\\s)(' + QUALITY_TOKENS.join('|') + ')\\s*$', 'i');

export function parseVariantLabel(label: string | null | undefined): VariantLabelParts {
  let rest = (label || '').trim();
  const chips: VariantChip[] = [];

  const subs = SUBTITLES.exec(rest);
  if (subs) {
    const lang = subs[1].trim();
    if (lang) chips.push({ text: lang + ' subs', kind: 'subtitles' });
    rest = (rest.slice(0, subs.index) + ' ' + rest.slice(subs.index + subs[0].length)).replace(/\s+/g, ' ').trim();
  }

  const quality: string[] = [];
  for (let m = TRAILING_QUALITY.exec(rest); m; m = TRAILING_QUALITY.exec(rest)) {
    quality.unshift(m[1]);
    rest = rest.slice(0, m.index).trim();
  }

  if (!rest) {
    // Only tags: show them large rather than an empty headline.
    return { primary: quality.join(' ') || 'Version', chips };
  }
  return { primary: rest, chips: chips.concat(quality.map((text) => ({ text, kind: 'quality' as const }))) };
}
