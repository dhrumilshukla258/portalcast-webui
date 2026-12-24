// SSA and ASS files to cues: the text and, of a style, what our captions show (font, slant, lines, spacing, opacity).
import { cueOf, parseTime, type Cue } from './cues.ts';

const COMMA = /[\s\t]*,[\s\t]*/;
const plain = (text: string): string => text.replace(/\{[^}]+\}/g, '').replace(/\\N/g, '\n');

function styleOf(field: (name: string) => string | undefined): Record<string, string> {
  const is = (name: string) => !!parseInt(field(name) ?? '', 10);
  const style: Record<string, string> = {};
  const font = field('Fontname');
  const spacing = parseFloat(field('Spacing') ?? '');
  const opacity = parseFloat(field('AlphaLevel') ?? '');
  if (font) style['font-family'] = font;
  if (is('Italic')) style['font-style'] = 'italic';
  if (is('Underline')) style['text-decoration'] = 'underline';
  if (is('StrikeOut')) style['text-decoration'] = 'line-through';
  if (spacing) style['letter-spacing'] = `${spacing}px`;
  if (!Number.isNaN(opacity)) style.opacity = String(opacity);
  return style;
}

export function parseSsa(lines: string[]): Cue[] {
  const cues: Cue[] = [];
  const styles: Record<string, Record<string, string>> = {};
  let section: 'styles' | 'events' | null = null;
  let format: string[] | null = null;
  let cue: Cue | null = null;
  for (const line of lines) {
    const values = () => line.replace(/^\w+:[\s\t]*/, '').split(COMMA);
    if (/^\[.*Styles\]$/.test(line)) {
      section = 'styles';
      format = cue = null;
    } else if (/^\[.*Events\]$/.test(line)) {
      section = 'events';
      format = cue = null;
    } else if (/^\[.*\]$/.test(line)) {
      section = cue = null; // fonts, pictures
    } else if (!section || line === '') {
      cue = null;
    } else if (/^Format:/.test(line)) {
      format = values();
    } else if (section === 'styles') {
      if (!format || !/^Style:/.test(line)) continue;
      const names = format;
      const got = values();
      styles[got[names.indexOf('Name')] || 'Default'] = styleOf((name) => got[names.indexOf(name)]);
    } else if (/^Dialogue:/.test(line)) {
      cue = null;
      if (!format) continue;
      const names = format;
      const got = values();
      const field = (name: string) => got[names.indexOf(name)];
      const said = plain(got.slice(names.length - 1).join(', '));
      cue = cueOf(parseTime(field('Start')), parseTime(field('End')), field('Name') ? `<v ${field('Name')}>${said}` : said);
      if (!cue) continue;
      const style = styles[field('Style') ?? ''];
      if (style && Object.keys(style).length) cue.style = style;
      cues.push(cue);
    } else if (/^\w+:/.test(line)) {
      cue = null; // a comment, a picture
    } else if (cue) {
      cue.text += `\n${plain(line)}`;
    }
  }
  return cues;
}
