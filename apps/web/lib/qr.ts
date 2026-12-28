/**
 * A QR code for a short text, such as a link to open on a phone: the squares, row by row, true for the dark ones.
 *
 * Made here, so that a private link isn't sent to anyone to be drawn. It follows ISO/IEC 18004 with one choice of each thing it leaves open: bytes, the
 * medium error correction (a seventh of it can be unreadable), and the smallest size up to version 10, which holds 213 bytes.
 */
const MOST = 10;
/** Of each size, from version 1: error correction bytes in a block, and how many blocks. */
const CORRECTION = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

/** The squares left for data and its correction, once the fixed patterns are drawn. */
function room(version: number): number {
  const marks = Math.floor(version / 7) + 2;
  const all = (16 * version + 128) * version + 64;
  return version === 1 ? all : all - (25 * marks - 10) * marks + 55 - (version >= 7 ? 36 : 0);
}
const dataBytes = (version: number) => Math.floor(room(version) / 8) - CORRECTION[version - 1]! * BLOCKS[version - 1]!;

/** Multiplying in the field of 256 the correction is worked out in. */
function multiply(a: number, b: number): number {
  let made = 0;
  for (let bit = 7; bit >= 0; bit -= 1) made = (made << 1) ^ ((made >>> 7) * 0x11d) ^ (((b >>> bit) & 1) * a);
  return made;
}

/** The Reed-Solomon bytes for a block. */
function correction(data: readonly number[], length: number): number[] {
  const divisor: number[] = [...new Array<number>(length - 1).fill(0), 1];
  for (let at = 0, root = 1; at < length; at += 1, root = multiply(root, 2)) for (let i = 0; i < length; i += 1) divisor[i] = multiply(divisor[i]!, root) ^ (divisor[i + 1] ?? 0);
  const left = new Array<number>(length).fill(0);
  for (const byte of data) {
    const factor = byte ^ left.shift()!;
    left.push(0);
    divisor.forEach((each, i) => (left[i] = left[i]! ^ multiply(each, factor)));
  }
  return left;
}

/** The text's bytes with their length before them, filled up, and each block's correction, in the order they're drawn. */
function codewords(bytes: Uint8Array, version: number): number[] {
  const size = dataBytes(version);
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit -= 1) bits.push((value >>> bit) & 1);
  };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) put(byte, 8);
  put(0, Math.min(4, size * 8 - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let filler = 0xec; bits.length < size * 8; filler ^= 0xec ^ 0x11) put(filler, 8);
  const data = Array.from({ length: size }, (_, at) => bits.slice(at * 8, at * 8 + 8).reduce((made, bit) => made * 2 + bit, 0));

  const count = BLOCKS[version - 1]!;
  const short = Math.floor(size / count);
  const longOnes = size % count;
  let from = 0;
  const blocks = Array.from({ length: count }, (_, at) => data.slice(from, (from += short + (at >= count - longOnes ? 1 : 0))));
  const corrections = blocks.map((block) => correction(block, CORRECTION[version - 1]!));
  const woven = (parts: number[][]) => Array.from({ length: Math.max(...parts.map((part) => part.length)) }, (_, at) => parts.flatMap((part) => part[at] ?? [])).flat();
  return [...woven(blocks), ...woven(corrections)];
}

const MASKS: Array<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard a drawing would be to read: long runs, solid squares, what looks like a corner's mark, and too much of one colour. */
function penalty(dark: boolean[][]): number {
  const size = dark.length;
  let points = 0;
  const lines = [...dark, ...dark.map((_, x) => dark.map((row) => row[x]!))];
  for (const line of lines) {
    for (let from = 0, at = 1; at <= size; at += 1) {
      if (at < size && line[at] === line[from]) continue;
      if (at - from >= 5) points += at - from - 2;
      from = at;
    }
    const text = `0000${line.map(Number).join("")}0000`;
    for (let at = 0; at + 11 <= text.length; at += 1) if (/^(?:00001011101|10111010000)/.test(text.slice(at, at + 11))) points += 40;
  }
  for (let y = 0; y + 1 < size; y += 1) for (let x = 0; x + 1 < size; x += 1) if (dark[y]![x] === dark[y]![x + 1] && dark[y]![x] === dark[y + 1]![x] && dark[y]![x] === dark[y + 1]![x + 1]) points += 3;
  const share = dark.flat().filter(Boolean).length / (size * size);
  return points + Math.floor(Math.abs(share * 20 - 10)) * 10;
}

/** The squares, or null for a text that's too long. The quiet edge around them, four squares wide, is for whoever draws them. */
export function qrCode(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  const version = Array.from({ length: MOST }, (_, at) => at + 1).find((each) => dataBytes(each) * 8 >= 4 + (each < 10 ? 8 : 16) + bytes.length * 8);
  if (!version) return null;
  const size = version * 4 + 17;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  /** What a mask leaves alone. */
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, on: boolean) => {
    dark[y]![x] = on;
    fixed[y]![x] = true;
  };

  for (let at = 0; at < size; at += 1) {
    set(6, at, at % 2 === 0);
    set(at, 6, at % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const)
    for (let dy = -4; dy <= 4; dy += 1)
      for (let dx = -4; dx <= 4; dx += 1) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (dark[cy + dy]?.[cx + dx] !== undefined) set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
  const marks: number[] = [];
  if (version > 1) {
    const count = Math.floor(version / 7) + 2;
    const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
    for (let at = size - 7; marks.length < count - 1; at -= step) marks.unshift(at);
    marks.unshift(6);
  }
  for (const cy of marks)
    for (const cx of marks) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i += 1) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let i = 0; i < 18; i += 1) {
      const [near, far] = [Math.floor(i / 3), size - 11 + (i % 3)];
      set(near, far, ((bits >>> i) & 1) === 1);
      set(far, near, ((bits >>> i) & 1) === 1);
    }
  }
  /** Which mask was used, twice over. Medium correction is 00. */
  const format = (mask: number) => {
    let rest = mask;
    for (let i = 0; i < 10; i += 1) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((mask << 10) | rest) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);

  // Two columns at a time, from the right, up and then down.
  const words = codewords(bytes, version);
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let down = 0; down < size; down += 1) {
      const y = up ? size - 1 - down : down;
      for (const x of [right, right - 1]) {
        if (fixed[y]![x]) continue;
        dark[y]![x] = (((words[at >>> 3] ?? 0) >>> (7 - (at & 7))) & 1) === 1;
        at += 1;
      }
    }
  }

  const masked = MASKS.map((mask, number) => {
    format(number);
    return dark.map((row, y) => row.map((on, x) => (fixed[y]![x] ? on : on !== mask(x, y))));
  });
  const points = masked.map(penalty);
  return masked[points.indexOf(Math.min(...points))]!;
}

/** The dark squares as an SVG path, one unit to a square, with the quiet edge left around them; and the drawing's size. */
export function qrPath(text: string): { path: string; size: number } | null {
  const code = qrCode(text);
  if (!code) return null;
  const path = code.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x + 4},${y + 4}h1v1h-1z`] : []))).join("");
  return { path, size: code.length + 8 };
}
