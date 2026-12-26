/** Where a chart's axis ends. */

/** The next clean number at or above the largest value: 1, 2, 5, 10, 20, 50 and so on. At least 2, so the middle line is a whole number. */
export function niceTop(largest: number): number {
  if (largest <= 2) return 2;
  const power = 10 ** Math.floor(Math.log10(largest));
  const top = [1, 2, 4, 5, 10].map((step) => step * power).find((step) => step >= largest) ?? 10 * power;
  return top % 2 ? top + 1 : top;
}
