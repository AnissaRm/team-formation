import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import {
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  detectInitialLanguage,
  isAppLanguage,
  storeLanguage,
  type AppLanguage,
} from './language';
import { resources } from './resources';

void i18n.use(initReactI18next).init({
  resources,
  lng: detectInitialLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...SUPPORTED_LANGUAGES],
  defaultNS: 'translation',
  interpolation: { escapeValue: false }, // React already escapes
  initAsync: false, // resources are bundled, so the instance is ready immediately
  returnNull: false,
});

// <html lang> follows the interface language from the start, also after a reload in Turkish
// (screen readers and hyphenation read it), and on every change, wherever it comes from.
const syncDocumentLanguage = () => {
  if (typeof document !== 'undefined') document.documentElement.lang = currentLanguage();
};
syncDocumentLanguage();
i18n.on('languageChanged', syncDocumentLanguage);

/** Language of the interface right now, always a supported one. */
export function currentLanguage(): AppLanguage {
  return isAppLanguage(i18n.language) ? i18n.language : DEFAULT_LANGUAGE;
}

/** Changes the interface language and remembers it on this browser. */
export async function setLanguage(language: AppLanguage): Promise<void> {
  storeLanguage(language);
  await i18n.changeLanguage(language);
}

export { i18n };
export { SUPPORTED_LANGUAGES } from './language';
export type { AppLanguage } from './language';
