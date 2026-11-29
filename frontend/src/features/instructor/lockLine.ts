import type { TFunction } from 'i18next';
import { currentLanguage } from '../../i18n';
import { APP_TIME_ZONE } from '../../i18n/format';

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Locks 24 Nov · in 2 days" / "Locked 20 Nov · 7 days ago", in Istanbul time (D18). */
export function lockLine(lockAt: string, t: TFunction, now: Date = new Date()): string {
  const lock = new Date(lockAt);
  const locale = currentLanguage() === 'tr' ? 'tr-TR' : 'en-GB';
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: APP_TIME_ZONE,
    day: 'numeric',
    month: 'short',
  }).format(lock);
  // Whole calendar days between the two dates in Istanbul, so "tomorrow" means the next date.
  const dayKey = (d: Date) =>
    Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIME_ZONE }).format(d));
  const days = Math.round((dayKey(lock) - dayKey(now)) / DAY_MS);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
  const passed = lock.getTime() <= now.getTime();
  return t(passed ? 'instructor.dashboard.locked' : 'instructor.dashboard.locks', {
    date,
    relative,
  });
}
