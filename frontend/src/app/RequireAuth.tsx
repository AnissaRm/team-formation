import { Alert, Button, Center, Loader, Stack, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, useLocation } from 'react-router';
import { errorMessage } from '../api';
import { useMe } from './session';

/**
 * Guard for every signed-in route. Asks GET /auth/me; nobody logged in -> /login (the page
 * they wanted is kept in location state so login can send them back).
 * The server enforces every permission; this only decides what to show.
 */
export function RequireAuth() {
  const { t } = useTranslation();
  const location = useLocation();
  const me = useMe();

  if (me.isPending) {
    return (
      <Center mih="50vh" role="status" aria-live="polite">
        <Loader aria-label={t('common.status.loading')} />
      </Center>
    );
  }

  if (me.isError) {
    return (
      <Center mih="50vh" p="md">
        <Alert color="red" role="alert" maw={480}>
          <Stack gap="xs" align="flex-start">
            <Text>{errorMessage(me.error)}</Text>
            <Button size="compact-sm" variant="light" onClick={() => void me.refetch()}>
              {t('common.status.retry')}
            </Button>
          </Stack>
        </Alert>
      </Center>
    );
  }

  if (me.data === null) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}
