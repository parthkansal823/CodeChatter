/** The codes read back the way a phone does, from the squares alone. The tables here are ISO/IEC 18004's own, not the ones the code works out. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { qrCode } from "./qr";

/** For medium correction, by version: correction bytes in a block, then how many blocks there are of which size. */
const LAYOUT: Record<number, [number, ...Array<[number, number]>]> = {
  1: [10, [1, 16]], 2: [16, [1, 28]], 3: [26, [1, 44]], 4: [18, [2, 32]], 5: [24, [2, 43]],
  6: [16, [4, 27]], 7: [18, [4, 31]], 8: [22, [2, 38], [2, 39]], 9: [22, [3, 36], [2, 37]], 10: [26, [4, 43], [1, 44]],
};
const MARKS: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
/** Medium correction's format bits, by mask. */
const FORMATS = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];
const MASKS = [
  (i: number, j: number) => (i + j) % 2,
  (i: number) => i % 2,
  (_: number, j: number) => j % 3,
  (i: number, j: number) => (i + j) % 3,
  (i: number, j: number) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2,
  (i: number, j: number) => ((i * j) % 2) + ((i * j) % 3),
  (i: number, j: number) => (((i * j) % 2) + ((i * j) % 3)) % 2,
  (i: number, j: number) => (((i + j) % 2) + ((i * j) % 3)) % 2,
];
const POWERS = [1];
for (let at = 1; at < 255; at += 1) POWERS.push((POWERS[at - 1]! << 1) ^ (POWERS[at - 1]! > 127 ? 0x11d : 0));
const times = (a: number, b: number) => (a && b ? POWERS[(POWERS.indexOf(a) + POWERS.indexOf(b)) % 255]! : 0);

function read(dark: boolean[][]): { version: number; text: string } {
  const size = dark.length;
  const version = (size - 17) / 4;
  const at = (row: number, column: number) => Number(dark[row]![column]);
  const corner = [...[0, 1, 2, 3, 4, 5, 7, 8].map((row) => at(row, 8)), ...[7, 5, 4, 3, 2, 1, 0].map((column) => at(8, column))];
  const others = [...Array.from({ length: 8 }, (_, i) => at(8, size - 1 - i)), ...Array.from({ length: 7 }, (_, i) => at(size - 7 + i, 8))];
  assert.deepEqual(corner, others, "both copies of the format say the same");
  const mask = FORMATS.indexOf(corner.reduce((made, bit, i) => made | (bit << i), 0));
  assert.notEqual(mask, -1, "the format is one there is");

  const marks = MARKS[version]!;
  const fixed = (row: number, column: number) =>
    row === 6 || column === 6 || (row < 9 && (column < 9 || column >= size - 8)) || (row >= size - 8 && column < 9) ||
    (version >= 7 && ((row < 6 && column >= size - 11) || (column < 6 && row >= size - 11))) ||
    marks.some((y) => marks.some((x) => !(y === 6 && (x === 6 || x === size - 7)) && !(x === 6 && y === size - 7) && Math.abs(row - y) < 3 && Math.abs(column - x) < 3));
  const bits: number[] = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= right === 8 ? 3 : 2, up = !up)
    for (let step = 0; step < size; step += 1) {
      const row = up ? size - 1 - step : step;
      for (const column of [right, right - 1]) if (!fixed(row, column)) bits.push(at(row, column) ^ Number(MASKS[mask]!(row, column) === 0));
    }

  const words = Array.from({ length: bits.length >> 3 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((made, bit) => made * 2 + bit, 0));
  const [extra, ...groups] = LAYOUT[version]!;
  const blocks = groups.flatMap(([count, length]) => Array.from({ length: count }, () => ({ length, words: [] as number[] })));
  let next = 0;
  for (let i = 0; i < Math.max(...blocks.map(({ length }) => length)); i += 1) for (const block of blocks) if (i < block.length) block.words.push(words[next++]!);
  for (let i = 0; i < extra; i += 1) for (const block of blocks) block.words.push(words[next++]!);
  assert.equal(next, words.length, "every word belongs to a block");
  // Nothing to put right: each block divides evenly.
  for (const block of blocks) for (let power = 0; power < extra; power += 1) assert.equal(block.words.reduce((sum, word) => times(sum, POWERS[power]!) ^ word, 0), 0);

  const data = blocks.flatMap((block) => block.words.slice(0, block.length)).flatMap((word) => Array.from({ length: 8 }, (_, i) => (word >> (7 - i)) & 1));
  const take = (from: number, length: number) => data.slice(from, from + length).reduce((made, bit) => made * 2 + bit, 0);
  assert.equal(take(0, 4), 4, "it says it's bytes");
  const head = version < 10 ? 8 : 16;
  return { version, text: new TextDecoder().decode(Uint8Array.from({ length: take(4, head) }, (_, i) => take(4 + head + i * 8, 8))) };
}

test("every size there is reads back as what went in", () => {
  const link = "https://codechatter.example/api/apps/";
  const seen = new Set<number>();
  for (let length = 1; length <= 213; length += 4) {
    const text = (link + "aB3_-xQ7".repeat(30)).slice(0, length);
    const code = qrCode(text)!;
    const { version, text: said } = read(code);
    assert.equal(said, text);
    seen.add(version);
  }
  assert.deepEqual([...seen], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("the smallest that holds it, up to the most it takes", () => {
  assert.equal(qrCode("x".repeat(14))!.length, 21);
  assert.equal(qrCode("x".repeat(15))!.length, 25);
  assert.equal(qrCode("x".repeat(213))!.length, 57);
  assert.equal(qrCode("x".repeat(214)), null);
});

test("letters that take more than a byte", () => {
  assert.equal(read(qrCode("नमस्ते, ça va? 🙂")!).text, "नमस्ते, ça va? 🙂");
});

test("the corners a camera looks for", () => {
  const code = qrCode("https://codechatter.example")!;
  const mark = ["#######", "#     #", "# ### #", "# ### #", "# ### #", "#     #", "#######"];
  const corner = (top: number, left: number) => mark.map((_, y) => mark.map((__, x) => (code[top + y]![left + x] ? "#" : " ")).join(""));
  for (const [top, left] of [[0, 0], [0, code.length - 7], [code.length - 7, 0]] as const) assert.deepEqual(corner(top, left), mark);
});
