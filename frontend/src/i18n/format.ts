import { currentLanguage } from './index';
import type { AppLanguage } from './language';

// D18: the API stores and sends UTC; people enter and see Europe/Istanbul time.

export const APP_TIME_ZONE = 'Europe/Istanbul';

const LOCALES: Record<AppLanguage, string> = { en: 'en-GB', tr: 'tr-TR' };

function toDate(iso: string): Date {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Invalid date: ${iso}`);
  return date;
}

function format(iso: string, options: Intl.DateTimeFormatOptions, language?: AppLanguage): string {
  return new Intl.DateTimeFormat(LOCALES[language ?? currentLanguage()], {
    timeZone: APP_TIME_ZONE,
    ...options,
  }).format(toDate(iso));
}

/** "20 Nov 2026, 23:59" in Istanbul time, in the interface language. */
export function formatDateTime(iso: string, language?: AppLanguage): string {
  return format(iso, { dateStyle: 'medium', timeStyle: 'short' }, language);
}

/** The Istanbul calendar day of an instant, "2026-12-16": to tell today from earlier (D18). */
export function istanbulDay(date: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(typeof date === 'string' ? toDate(date) : date);
}

export function formatDate(iso: string, language?: AppLanguage): string {
  return format(iso, { dateStyle: 'medium' }, language);
}

export function formatTime(iso: string, language?: AppLanguage): string {
  return format(iso, { timeStyle: 'short' }, language);
}

// --- <input type="datetime-local"> helpers: the form value is Istanbul wall-clock time ---

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function wallClockIn(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

function offsetMs(date: Date): number {
  const w = wallClockIn(date);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** UTC ISO string from the API -> "YYYY-MM-DDTHH:mm" in Istanbul time for a datetime-local input. */
export function utcToIstanbulInput(iso: string): string {
  const w = wallClockIn(toDate(iso));
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
}

/** "YYYY-MM-DDTHH:mm" typed in Istanbul time -> UTC ISO string for the API ("...:00Z"). */
export function istanbulInputToUtc(local: string): string {
  const match = LOCAL_INPUT.exec(local);
  if (!match) throw new RangeError(`Invalid date-time: ${local}`);
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const first = asUtc - offsetMs(new Date(asUtc));
  const result = asUtc - offsetMs(new Date(first)); // second pass settles any offset change
  return new Date(result).toISOString().replace('.000Z', 'Z');
}
