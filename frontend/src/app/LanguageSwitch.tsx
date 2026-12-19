import { SegmentedControl } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES, currentLanguage } from '../i18n';
import { isAppLanguage } from '../i18n/language';
import { useChangeLanguage } from './session';

/**
 * EN | TR. A box from 768 px; plain text on phones, the active language bold (#141).
 * Works before login (remembered on this browser) and after (also saved on the account).
 */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const { change, isSaving } = useChangeLanguage();
  const active = isAppLanguage(i18n.language) ? i18n.language : currentLanguage();
  return (
    <SegmentedControl
      size="xs"
      classNames={{
        root: 'ek-lang',
        control: 'ek-lang-control',
        indicator: 'ek-lang-indicator',
        label: 'ek-lang-label',
      }}
      aria-label={t('common.header.language')}
      value={active}
      disabled={isSaving}
      onChange={(value) => {
        if (isAppLanguage(value)) change(value);
      }}
      data={SUPPORTED_LANGUAGES.map((language) => ({
        value: language,
        label: language.toUpperCase(),
      }))}
    />
  );
}
