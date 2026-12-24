// WebVTT and SRT files to cues. A broken cue is left out; the rest of the file stays.
export interface Cue {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
  /** SSA only: the few looks our captions keep. */
  style?: Record<string, string>;
}

const TIME = /^(?:(\d{1,2}):)?(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/;
const ARROW = /[\s\t]*-->[\s\t]+/;
const SETTING_LINE = /^[\s\t]*(region|vertical|line|position|size|align)[:=]/;

export function parseTime(text: string | undefined): number | null {
  const part = TIME.exec(text ?? '');
  if (!part) return null;
  const minutes = Number(part[2]);
  const seconds = Number(part[3]);
  if (minutes > 59 || seconds > 59) return null;
  return Number(part[1] ?? 0) * 3600 + minutes * 60 + seconds + Number((part[4] ?? '').padEnd(3, '0')) / 1000;
}

export const cueOf = (start: number | null, end: number | null, text: string, id = ''): Cue | null =>
  start !== null && end !== null && end > start ? { id, startTime: start, endTime: end, text } : null;

export const linesOf = (text: string): string[] => text.replace(/^\uFEFF/, '').split(/\r?\n|\r/).map((line) => line.trim());

/** Both formats: a line with `-->`, then the text up to an empty line. */
function parseBlocks(lines: string[], isSrt: boolean): Cue[] {
  const cues: Cue[] = [];
  let cue: Cue | null = null;
  /** Inside a block; `cue` null: one that is left out (a note, a region, a cue with a broken time). */
  let isInBlock = false;
  let before = '';
  for (const line of [...lines, '']) {
    if (line === '') {
      if (cue) cues.push(cue);
      cue = null;
      isInBlock = false;
    } else if (isInBlock) {
      // Settings may stand on a line of their own, before the text.
      if (cue && (isSrt || cue.text || !SETTING_LINE.test(line))) cue.text += (cue.text ? '\n' : '') + line;
    } else if (!isSrt && /^(NOTE|REGION|STYLE$)/.test(line)) {
      isInBlock = true;
    } else if (line.includes('-->')) {
      const [start, rest = ''] = (isSrt ? line.replace(/,/g, '.') : line).split(ARROW);
      cue = cueOf(parseTime(start), parseTime(rest.split(/[\s\t]+/)[0]), '', before);
      isInBlock = !isSrt || cue !== null;
    }
    before = line;
  }
  return cues;
}

/** `type`: the file's kind or its content type (`srt`, `text/x-ssa`); WebVTT when it says neither. */
export async function parseCues(text: string, type: string): Promise<Cue[]> {
  const lines = linesOf(text);
  const cues = /\b(ssa|ass)\b/.test(type) ? (await import('./ownSsa.ts')).parseSsa(lines) : parseBlocks(lines, /\b(srt|subrip)\b/.test(type));
  return cues.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
}
