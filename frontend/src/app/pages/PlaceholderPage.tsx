import { Stack, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';

interface PlaceholderPageProps {
  /** Key under common.screens.* */
  screen: string;
  owner: string;
  reqs: string;
}

/**
 * Stands in for a screen that its owner has not built yet. To build a screen, replace the route's
 * element in app/router.tsx with the real page from src/features/<feature>/.
 */
export function PlaceholderPage({ screen, owner, reqs }: PlaceholderPageProps) {
  const { t } = useTranslation();
  return (
    <Stack gap="xs" p="md">
      <Title order={2}>{t(`common.screens.${screen}`)}</Title>
      <Text fw={500}>{t('common.placeholder.title')}</Text>
      <Text c="dimmed">{t('common.placeholder.body', { owner, reqs })}</Text>
    </Stack>
  );
}
