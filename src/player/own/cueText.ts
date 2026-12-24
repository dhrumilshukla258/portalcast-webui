// The text of a cue with its few WebVTT tags, as page elements. The words go in as text, never as HTML: a subtitle
// file comes from anywhere.
const ELEMENT: Record<string, string> = { c: 'span', i: 'i', b: 'b', u: 'u', ruby: 'ruby', rt: 'rt', v: 'span', lang: 'span' };
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#039': "'", nbsp: '\u00A0', lrm: '\u200E', rlm: '\u200F' };
const COLOURS = ['white', 'lime', 'cyan', 'red', 'yellow', 'magenta', 'blue', 'black'];

// Own names only: `constructor` is in every object.
const has = (list: Record<string, string>, name: string) => Object.prototype.hasOwnProperty.call(list, name);

const words = (text: string): string => text.replace(/&(#?\w+);/g, (all, name: string) => (has(ENTITY, name) ? ENTITY[name] : all));

export function cueNodes(text: string, page: Pick<Document, 'createElement' | 'createTextNode' | 'createDocumentFragment'> = document): DocumentFragment {
  const root = page.createDocumentFragment();
  const open: { name: string; node: Node }[] = [];
  const add = (node: Node) => (open[open.length - 1]?.node ?? root).appendChild(node);
  // Words, or a tag; a `<` that nothing closes takes the rest with it.
  const pieces = /([^<]+)|<([^>]*)>?/g;
  for (let piece = pieces.exec(text); piece; piece = pieces.exec(text)) {
    const [, said, tag] = piece;
    if (said !== undefined) {
      add(page.createTextNode(words(said)));
      continue;
    }
    const [, end, name, classes, more] = /^(\/?)([a-z]*)((?:\.[^\s.]+)*)\s*([\s\S]*)$/.exec(tag ?? '') ?? [];
    if (!name || !has(ELEMENT, name)) continue; // a time, or a tag of another format
    if (end) {
      const at = open.map((o) => o.name).lastIndexOf(name);
      if (at >= 0) open.length = at;
      continue;
    }
    const element = page.createElement(ELEMENT[name]);
    for (const colour of classes.split('.')) {
      if (COLOURS.includes(colour)) element.style.color = colour;
      else if (colour.startsWith('bg_') && COLOURS.includes(colour.slice(3))) element.style.backgroundColor = colour.slice(3);
    }
    if (name === 'lang' && more) element.lang = words(more);
    add(element);
    open.push({ name, node: element });
  }
  return root;
}
