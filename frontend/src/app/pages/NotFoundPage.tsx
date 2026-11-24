import { useTranslation } from 'react-i18next';
import { StatusPage } from './StatusPage';

export function NotFoundPage() {
  const { t } = useTranslation();
  return <StatusPage title={t('common.notFound.title')} body={t('common.notFound.body')} />;
}
