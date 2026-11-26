import { APP_TIME_ZONE } from '../../i18n/format';
import type { AppLanguage } from '../../i18n';

const LOCALES: Record<AppLanguage, string> = { en: 'en-GB', tr: 'tr-TR' };

export type DayPart = 'morning' | 'afternoon' | 'evening';

/** Morning 05:00–11:59, afternoon 12:00–17:59, evening otherwise, in Istanbul time (D18). */
export function dayPart(now: Date): DayPart {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: APP_TIME_ZONE,
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(now),
  );
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

/** "Thursday 26 November" / "26 Kasım Perşembe" in Istanbul time. */
export function longDate(now: Date, language: AppLanguage): string {
  return new Intl.DateTimeFormat(LOCALES[language], {
    timeZone: APP_TIME_ZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
}

/** First word of the full name, for the greeting. */
export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? '';
}
