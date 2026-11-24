import type { ReactNode } from 'react';
import { Button, Center, Stack, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

interface StatusPageProps {
  title: string;
  body: string;
  /** Extra actions next to "Back to home" (for example a retry button). */
  actions?: ReactNode;
}

/** Full-page message with a way out (USE-5: say what happened and what to do next). */
export function StatusPage({ title, body, actions }: StatusPageProps) {
  const { t } = useTranslation();
  return (
    <Center mih="50vh" p="md">
      <Stack align="center" gap="xs" maw={480} ta="center" role="alert">
        <Title order={2}>{title}</Title>
        <Text c="dimmed">{body}</Text>
        {actions}
        <Button component={Link} to="/" variant="light" mt="sm">
          {t('common.status.backHome')}
        </Button>
      </Stack>
    </Center>
  );
}
