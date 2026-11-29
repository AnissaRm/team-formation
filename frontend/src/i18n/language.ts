// Which languages exist and which one to start with.
// localStorage only ever holds the language code, never any student data.

export const SUPPORTED_LANGUAGES = ['en', 'tr'] as const;
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: AppLanguage = 'en';
const STORAGE_KEY = 'tf.language';

export function isAppLanguage(value: unknown): value is AppLanguage {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

export function readStoredLanguage(): AppLanguage | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isAppLanguage(value) ? value : null;
  } catch {
    return null; // storage can be blocked (private mode)
  }
}

export function storeLanguage(language: AppLanguage): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // ignore: the language still changes for this session
  }
}

/** Before login: last choice on this browser, then the browser language, then English. */
export function detectInitialLanguage(): AppLanguage {
  const stored = readStoredLanguage();
  if (stored) return stored;
  const browser = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : '';
  return browser.startsWith('tr') ? 'tr' : DEFAULT_LANGUAGE;
}
