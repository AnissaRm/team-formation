import { useTranslation } from 'react-i18next';
import { StatusPage } from './StatusPage';

export function ForbiddenPage() {
  const { t } = useTranslation();
  return <StatusPage title={t('common.forbidden.title')} body={t('common.forbidden.body')} />;
}
