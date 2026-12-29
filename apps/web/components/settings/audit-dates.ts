/** A day chosen in a log's From or To, as the first or last moment of it where the reader is. Null when it isn't a day. */
export function dateBound(value: string, end: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day) return null;
  // The next local midnight includes the whole chosen day even when daylight saving changes its length.
  if (end) {
    date.setDate(date.getDate() + 1);
    date.setHours(0, 0, 0, 0);
    date.setMilliseconds(-1);
  }
  const iso = date.toISOString();
  return /^\d{4}-/.test(iso) ? iso : null;
}
