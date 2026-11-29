import { useEffect } from 'react';
import { currentLanguage, setLanguage } from '../i18n';
import { useMe } from './session';

/** After login (or on reload) the language saved on the account wins over the browser's. */
export function LanguageSync() {
  const language = useMe().data?.language;
  useEffect(() => {
    if (language && language !== currentLanguage()) void setLanguage(language);
  }, [language]);
  return null;
}
