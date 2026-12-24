// A QR code for the TV sign-in: the same modules and the same picture as qrcode 1.5.4 drew with error
// correction level M. Ported from that package (MIT, Ryan Day; after Kazuhiko Arase) and dijkstrajs
// (MIT, Wyatt Baldwin): licences in vendor/qrcode. Kanji mode is left out, as the package leaves it
// off by default. "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

// Per version 1..40: all codewords, error correction codewords (level M) and blocks (level M).
const CODEWORDS = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991, 1085, 1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051, 2185, 2323, 2465, 2611, 2761, 2876, 3034, 3196, 3362, 3532, 3706];
const EC_CODEWORDS = [10, 16, 26, 36, 48, 64, 72, 88, 110, 130, 150, 176, 198, 216, 240, 280, 308, 338, 364, 416, 442, 476, 504, 560, 588, 644, 700, 728, 784, 812, 868, 924, 980, 1036, 1064, 1120, 1204, 1260, 1316, 1372];
const EC_BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const EC_LEVEL_BITS = 0; // M

// --- The text as segments of digits, upper-case characters or bytes, chosen for the fewest bits ---

const NUMERIC = 0;
const ALPHANUMERIC = 1;
const BYTE = 2;
type Mode = typeof NUMERIC | typeof ALPHANUMERIC | typeof BYTE;
const MODE_BITS = [1, 2, 4];
const COUNT_BITS = [[10, 12, 14], [9, 11, 13], [8, 16, 16]];
const ALPHANUMERIC_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

interface Segment {
  mode: Mode;
  data: string;
  /** Characters, or bytes of UTF-8 in byte mode. */
  length: number;
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const lengthIn = (mode: Mode, data: string) => (mode === BYTE ? utf8(data).length : data.length);
const countBits = (mode: Mode, version: number) => COUNT_BITS[mode][version < 10 ? 0 : version < 27 ? 1 : 2];

function dataBitsFor(mode: Mode, length: number): number {
  if (mode === NUMERIC) return 10 * Math.floor(length / 3) + (length % 3 ? (length % 3) * 3 + 1 : 0);
  if (mode === ALPHANUMERIC) return 11 * Math.floor(length / 2) + 6 * (length % 2);
  return length * 8;
}

/** The runs of digits, of the other upper-case characters and of everything else, in the text's order. */
function rawSegments(text: string): Segment[] {
  const found: (Segment & { at: number })[] = [];
  const kinds: [RegExp, Mode][] = [
    [/[0-9]+/g, NUMERIC],
    [/[A-Z $%*+\-./:]+/g, ALPHANUMERIC],
    [/[^A-Z0-9 $%*+\-./:]+/g, BYTE],
  ];
  for (const [pattern, mode] of kinds) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) found.push({ mode, data: match[0], length: match[0].length, at: match.index });
  }
  return found.sort((a, b) => a.at - b.at).map(({ mode, data }) => ({ mode, data, length: data.length }));
}

/** The cheapest way through every mode each run could be written in (the package's graph and its tie breaks). */
function optimalSegments(text: string, version: number): Segment[] {
  const nodes: Segment[] = [{ mode: BYTE, data: '', length: 0 }]; // node 0: the start
  const edges: [number, number][][] = [[]];
  const lastCount = [0];
  let previous = [0];
  for (const run of rawSegments(text)) {
    const modes: Mode[] = run.mode === NUMERIC ? [NUMERIC, ALPHANUMERIC, BYTE] : run.mode === ALPHANUMERIC ? [ALPHANUMERIC, BYTE] : [BYTE];
    const current: number[] = [];
    for (const mode of modes) {
      const id = nodes.length;
      const length = lengthIn(mode, run.data);
      nodes.push({ mode, data: run.data, length });
      edges.push([]);
      lastCount.push(0);
      current.push(id);
      for (const from of previous) {
        if (from && nodes[from].mode === mode) {
          edges[from].push([id, dataBitsFor(mode, lastCount[from] + length) - dataBitsFor(mode, lastCount[from])]);
          lastCount[from] += length;
        } else {
          if (from) lastCount[from] = length;
          edges[from].push([id, dataBitsFor(mode, length) + 4 + countBits(mode, version)]);
        }
      }
    }
    previous = current;
  }
  const end = nodes.length;
  for (const from of previous) edges[from].push([end, 0]);

  const cost: number[] = [0];
  const before: number[] = [];
  const open: [number, number][] = [[0, 0]]; // node, cost: cheapest first, equal ones as they came
  while (open.length) {
    const [node, soFar] = open.shift()!;
    for (const [to, step] of edges[node] ?? []) {
      const total = soFar + step;
      if (cost[to] !== undefined && cost[to] <= total) continue;
      cost[to] = total;
      before[to] = node;
      let i = open.length;
      while (i > 0 && open[i - 1][1] > total) i--;
      open.splice(i, 0, [to, total]);
    }
  }

  const path: Segment[] = [];
  for (let node = before[end]; node; node = before[node]) path.unshift(nodes[node]);
  return path.reduce<Segment[]>((merged, { mode, data }) => {
    const last = merged[merged.length - 1];
    if (last && last.mode === mode) {
      last.data += data;
      last.length = lengthIn(mode, last.data);
    } else merged.push({ mode, data, length: lengthIn(mode, data) });
    return merged;
  }, []);
}

/** The smallest version that holds the segments, or 0. */
function versionFor(segments: Segment[]): number {
  for (let version = 1; version <= 40; version++) {
    const room = (CODEWORDS[version - 1] - EC_CODEWORDS[version - 1]) * 8;
    if (segments.length === 1) {
      const { mode, length } = segments[0];
      const usable = room - countBits(mode, version) - 4;
      const capacity = mode === NUMERIC ? Math.floor((usable / 10) * 3) : mode === ALPHANUMERIC ? Math.floor((usable / 11) * 2) : Math.floor(usable / 8);
      if (length <= capacity) return version;
    } else if (segments.reduce((bits, s) => bits + 4 + countBits(s.mode, version) + dataBitsFor(s.mode, s.length), 0) <= room) {
      return version;
    }
  }
  return 0;
}

// --- Codewords: the bit stream, padding and Reed-Solomon over GF(256) ---

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const times = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function generator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= times(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

/** The error correction bytes of one block: the remainder of the division by the generator. */
function errorCorrection(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const rest = new Uint8Array(data.length + divisor.length - 1);
  rest.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i];
    for (let j = 0; j < divisor.length; j++) rest[i + j] ^= times(divisor[j], factor);
  }
  return rest.slice(data.length);
}

function codewords(version: number, segments: Segment[]): Uint8Array {
  const total = CODEWORDS[version - 1];
  const dataTotal = total - EC_CODEWORDS[version - 1];
  const bytes = new Uint8Array(total);
  let used = 0; // bits
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--, used++) if ((value >>> i) & 1) bytes[used >> 3] |= 0x80 >>> used % 8;
  };

  for (const { mode, data, length } of segments) {
    put(MODE_BITS[mode], 4);
    put(length, countBits(mode, version));
    if (mode === NUMERIC) {
      for (let i = 0; i < data.length; i += 3) {
        const group = data.slice(i, i + 3);
        put(Number(group), group.length * 3 + 1);
      }
    } else if (mode === ALPHANUMERIC) {
      let i = 0;
      for (; i + 2 <= data.length; i += 2) put(ALPHANUMERIC_CHARS.indexOf(data[i]) * 45 + ALPHANUMERIC_CHARS.indexOf(data[i + 1]), 11);
      if (i < data.length) put(ALPHANUMERIC_CHARS.indexOf(data[i]), 6);
    } else {
      utf8(data).forEach((b) => put(b, 8));
    }
  }
  if (used + 4 <= dataTotal * 8) put(0, 4);
  while (used % 8) put(0, 1);
  for (let i = 0; used < dataTotal * 8; i++) put(i % 2 ? 0x11 : 0xec, 8);

  // Split into blocks (the longer ones last), then take a byte of each block in turn.
  const blocks = EC_BLOCKS[version - 1];
  const long = total % blocks;
  const short = Math.floor(dataTotal / blocks);
  const divisor = generator(Math.floor(total / blocks) - short);
  const data: Uint8Array[] = [];
  const correction: Uint8Array[] = [];
  for (let b = 0, at = 0; b < blocks; b++) {
    const size = short + (b < blocks - long ? 0 : 1);
    data.push(bytes.slice(at, at + size));
    correction.push(errorCorrection(data[b], divisor));
    at += size;
  }
  const out = new Uint8Array(total);
  let n = 0;
  for (let i = 0; i <= short; i++) for (const block of data) if (i < block.length) out[n++] = block[i];
  for (let i = 0; i < divisor.length - 1; i++) for (const block of correction) out[n++] = block[i];
  return out;
}

// --- The square: fixed patterns, data, and the mask with the lowest penalty ---

export interface QrMatrix {
  size: number;
  /** One byte per module, row by row: 1 is dark. */
  data: Uint8Array;
}

/** Remainder of a BCH code, as used for the format and version bits. */
function bch(value: number, poly: number): number {
  const digits = (n: number) => 32 - Math.clz32(n);
  let rest = value;
  while (digits(rest) >= digits(poly)) rest ^= poly << (digits(rest) - digits(poly));
  return rest;
}

const MASKS: ((row: number, col: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0,
];

function penalty({ size, data }: QrMatrix): number {
  let points = 0;
  let dark = 0;
  for (let a = 0; a < size; a++) {
    // Along row `a` and down column `a`: runs of five or more, and what looks like a finder pattern.
    for (const [start, step] of [[a * size, 1], [a, size]]) {
      let run = 0;
      let last = -1;
      let window = 0;
      for (let b = 0; b < size; b++) {
        const module = data[start + b * step];
        if (module === last) run++;
        else {
          if (run >= 5) points += run - 2;
          last = module;
          run = 1;
        }
        window = ((window << 1) & 0x7ff) | module;
        if (b >= 10 && (window === 0x5d0 || window === 0x05d)) points += 40;
      }
      if (run >= 5) points += run - 2;
    }
  }
  for (let row = 0; row < size - 1; row++) {
    for (let col = 0; col < size - 1; col++) {
      const i = row * size + col;
      const sum = data[i] + data[i + 1] + data[i + size] + data[i + size + 1];
      if (sum === 0 || sum === 4) points += 3;
    }
  }
  for (let i = 0; i < data.length; i++) dark += data[i];
  return points + Math.abs(Math.ceil((dark * 100) / data.length / 5) - 10) * 10;
}

export function qrMatrix(text: string): QrMatrix {
  if (!text) throw new Error('No input text');
  const estimate = versionFor(rawSegments(text).map((s) => ({ ...s, length: lengthIn(s.mode, s.data) })));
  const segments = optimalSegments(text, estimate || 40);
  const version = versionFor(segments);
  if (!version) throw new Error('The amount of data is too big to be stored in a QR Code');
  const bytes = codewords(version, segments);

  const size = version * 4 + 17;
  const data = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size); // not for data, not masked
  const set = (row: number, col: number, dark: boolean) => {
    data[row * size + col] = dark ? 1 : 0;
    fixed[row * size + col] = 1;
  };

  // Finder patterns with their light border.
  for (const [top, left] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        if (top + r < 0 || top + r >= size || left + c < 0 || left + c >= size) continue;
        const ring = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6));
        set(top + r, left + c, ring || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      }
    }
  }
  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  // Alignment patterns: every crossing of these rows and columns but the three under the finders.
  if (version > 1) {
    const count = Math.floor(version / 7) + 2;
    const gap = size === 145 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
    const at = [6];
    for (let i = count - 2; i >= 0; i--) at.push(size - 7 - i * gap);
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < count; j++) {
        if ((i === 0 && (j === 0 || j === count - 1)) || (i === count - 1 && j === 0)) continue;
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) set(at[i] + r, at[j] + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
        }
      }
    }
  }
  const format = (mask: number) => {
    const value = (EC_LEVEL_BITS << 3) | mask;
    const bits = ((value << 10) | bch(value << 10, 0x537)) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const dark = ((bits >> i) & 1) === 1;
      set(i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, 8, dark);
      set(8, i < 8 ? size - i - 1 : i < 9 ? 15 - i : 14 - i, dark);
    }
    set(size - 8, 8, true);
  };
  format(0); // reserves its place before the data goes in
  if (version >= 7) {
    const bits = (version << 12) | bch(version << 12, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >> i) & 1) === 1;
      set(Math.floor(i / 3), (i % 3) + size - 11, dark);
      set((i % 3) + size - 11, Math.floor(i / 3), dark);
    }
  }

  // The data: two columns at a time from the right, up and down in turns.
  for (let col = size - 1, row = size - 1, up = -1, bit = 0; col > 0; col -= 2, up = -up) {
    if (col === 6) col--;
    for (; row >= 0 && row < size; row += up) {
      for (let c = 0; c < 2; c++) {
        const i = row * size + col - c;
        if (fixed[i]) continue;
        data[i] = (bit >> 3 < bytes.length ? bytes[bit >> 3] >>> (7 - (bit % 8)) : 0) & 1;
        bit++;
      }
    }
    row -= up;
  }

  const applyMask = (mask: number) => {
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const i = row * size + col;
        if (!fixed[i] && MASKS[mask](row, col)) data[i] ^= 1;
      }
    }
  };
  let best = 0;
  let lowest = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    format(mask);
    applyMask(mask);
    const points = penalty({ size, data });
    applyMask(mask); // off again
    if (points < lowest) {
      lowest = points;
      best = mask;
    }
  }
  applyMask(best);
  format(best);
  return { size, data };
}

// --- The picture ---

export interface QrPictureOptions {
  /** Width and height of the picture in pixels. */
  width: number;
  /** Light border, in modules. */
  margin: number;
  /** Colours as #rrggbbaa. */
  color: { dark: string; light: string };
}

const rgba = (hex: string) => [1, 3, 5, 7].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The picture's RGBA bytes. `width` must have a pixel for every module and the border. */
export function qrPixels({ size, data }: QrMatrix, { width, margin, color }: QrPictureOptions): { width: number; pixels: Uint8ClampedArray } {
  const scale = width / (size + margin * 2);
  const side = Math.floor((size + margin * 2) * scale);
  const edge = margin * scale;
  const dark = rgba(color.dark);
  const light = rgba(color.light);
  const pixels = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const inside = y >= edge && x >= edge && y < side - edge && x < side - edge;
      const module = inside && data[Math.floor((y - edge) / scale) * size + Math.floor((x - edge) / scale)];
      pixels.set(module ? dark : light, (y * side + x) * 4);
    }
  }
  return { width: side, pixels };
}

/** The code of `text` as a PNG data: address. */
export function qrDataUrl(text: string, options: QrPictureOptions): string {
  const { width, pixels } = qrPixels(qrMatrix(text), options);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = width;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(width, width);
  image.data.set(pixels);
  context.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}
