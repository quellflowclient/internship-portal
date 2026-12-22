/** Planned time for scheduled class days, including the first and last day. */
export function plannedHours(start: string, end: string, days: number[] | null | undefined, holidays: string[] | null | undefined, minutes: number | null | undefined): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || !Array.isArray(days) || !days.length || !minutes || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return null;
  const from = Date.parse(`${start}T00:00:00Z`), to = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > 3660 * 86400000) return null;
  const off = new Set(holidays ?? []), validDays = new Set(days); let count = 0;
  for (let t = from; t <= to; t += 86400000) {
    const d = new Date(t), date = d.toISOString().slice(0, 10), weekday = d.getUTCDay() || 7;
    if (validDays.has(weekday) && !off.has(date)) count++;
  }
  return count * minutes / 60;
}
