import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCues, parseTime } from '../src/player/own/cues.ts';
import { cueNodes } from '../src/player/own/cueText.ts';

const times = (cues) => cues.map((cue) => [cue.startTime, cue.endTime, cue.text]);

test('times with and without hours; nonsense is no time', () => {
  assert.equal(parseTime('01:02:03.5'), 3723.5);
  assert.equal(parseTime('02:03.045'), 123.045);
  for (const wrong of ['', undefined, '1:2:3', '00:99.000', '00:61:00.000', 'abc']) assert.equal(parseTime(wrong), null);
});

test('WebVTT: notes, styles, ids, settings, several lines, Windows line ends and a byte order mark', async () => {
  const file = '\uFEFFWEBVTT\r\n\r\nSTYLE\r\n::cue { color: red }\r\n\r\nNOTE\r\nnot shown\r\n\r\nfirst\r\n00:01.000 --> 00:02.000 align:start line:0\r\nOne\r\ntwo\r\n\r\n00:03.000 --> 00:04.000\r\nThree';
  const cues = await parseCues(file, 'text/vtt');
  assert.deepEqual(times(cues), [[1, 2, 'One\ntwo'], [3, 4, 'Three']]);
  assert.equal(cues[0].id, 'first');
});

test('a broken cue is left out, the rest stays, in the order of time', async () => {
  const file = 'WEBVTT\n\n00:05.000 --> 00:06.000\nlater\n\n00:xx.000 --> 00:02.000\nbroken\n\n00:09.000 --> 00:08.000\nbackwards\n\n00:01.000 --> 00:02.000\nsooner';
  assert.deepEqual(times(await parseCues(file, 'vtt')), [[1, 2, 'sooner'], [5, 6, 'later']]);
  assert.deepEqual(await parseCues('', 'vtt'), []);
  assert.deepEqual(await parseCues('<html>not a subtitle</html>', 'vtt'), []);
});

test('SRT: commas in the times, numbers before the cues', async () => {
  const file = '1\n00:00:01,500 --> 00:00:02,000\nOne, two\n\n2\n00:00:03,000 --> 00:00:04,000\nThree';
  assert.deepEqual(times(await parseCues(file, 'srt')), [[1.5, 2, 'One, two'], [3, 4, 'Three']]);
});

test('SSA: text with commas, line breaks, marks left out, the look of its style', async () => {
  const file = `[Script Info]
[V4+ Styles]
Format: Name, Fontname, Italic
Style: Main, Georgia, 1
[Events]
Format: Layer, Start, End, Style, Name, Text
Dialogue: 0, 0:00:01.00, 0:00:02.50, Main, , {\\an8}Yes, sir\\NNo
Dialogue: 0, wrong, 0:00:03.00, Main, , gone
`;
  const cues = await parseCues(file, 'text/x-ssa');
  assert.deepEqual(times(cues), [[1, 2.5, 'Yes, sir\nNo']]);
  assert.deepEqual(cues[0].style, { 'font-family': 'Georgia', 'font-style': 'italic' });
});

/** Just enough of a page to see what is built. */
const node = (name) => ({ name, style: {}, children: [], appendChild(child) { this.children.push(child); return child; } });
const page = { createElement: node, createTextNode: (text) => text, createDocumentFragment: () => node('') };
const shown = (part) => (typeof part === 'string' ? part : `${part.name && `<${part.name}>`}${part.children.map(shown).join('')}${part.name && `</${part.name}>`}`);

test('the text of a cue: its few tags, everything else as words, never as HTML', () => {
  const of = (text) => shown(cueNodes(text, page));
  assert.equal(of('a <i>b <b>c</b></i> d'), 'a <i>b <b>c</b></i> d');
  assert.equal(of('<v Anna>Hello <00:01.000>there'), '<span>Hello there</span>');
  assert.equal(of('<script>x</script><img src=y onerror=z>'), 'x');
  assert.equal(of('&lt;img src=x&gt; &amp;amp; &unknown;'), '<img src=x> &amp; &unknown;');
  assert.equal(of('<constructor>x</constructor> &toString;'), 'x &toString;');
  assert.equal(of('<i>never closed</b>, <'), '<i>never closed, </i>');
  assert.equal(cueNodes('<c.yellow.bg_blue>x</c>', page).children[0].style.color, 'yellow');
});
