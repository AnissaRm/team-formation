// Turns weekly slots into readable ranges, e.g. [9, 10, 11] -> "Monday 09:00–12:00".
// A slot is day * 24 + hour with Monday = 0 (D3), one hour long, so 9 = Monday 09:00–10:00.

const LOCALES: Record<string, string> = { en: 'en-GB', tr: 'tr-TR' };

export interface SlotRange {
  day: number;
  startHour: number;
  /** Exclusive: the range ends at this hour. */
  endHour: number;
  /** e.g. "Monday 09:00–12:00" / "Pazartesi 09:00–12:00" */
  label: string;
}

const time = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** 23 Nov 2026 is a Monday: day 0 of the grid. */
export function dayName(day: number, language: string, style: 'long' | 'short' = 'long'): string {
  return new Intl.DateTimeFormat(LOCALES[language] ?? language, {
    weekday: style,
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2026, 10, 23 + day, 12)));
}

/** Sorted, merged ranges; consecutive hours of the same day become one range. */
export function slotsToRanges(slots: readonly number[], language: string): SlotRange[] {
  const sorted = [...new Set(slots)].sort((a, b) => a - b);
  const ranges: SlotRange[] = [];
  for (const slot of sorted) {
    const day = Math.floor(slot / 24);
    const hour = slot % 24;
    const last = ranges[ranges.length - 1];
    if (last && last.day === day && last.endHour === hour) last.endHour = hour + 1;
    else ranges.push({ day, startHour: hour, endHour: hour + 1, label: '' });
  }
  for (const r of ranges) {
    r.label = `${dayName(r.day, language)} ${time(r.startHour)}–${time(r.endHour)}`;
  }
  return ranges;
}
