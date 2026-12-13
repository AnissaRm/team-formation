import { SegmentedControl } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES, currentLanguage } from '../i18n';
import { isAppLanguage } from '../i18n/language';
import { useChangeLanguage } from './session';

/** EN | TR. Works before login (remembered on this browser) and after (also saved on the account). */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const { change, isSaving } = useChangeLanguage();
  const active = isAppLanguage(i18n.language) ? i18n.language : currentLanguage();
  return (
    <SegmentedControl
      size="xs"
      classNames={{ root: 'ek-lang', label: 'ek-lang-label' }}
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
