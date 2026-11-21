import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { Button, Group, Text } from '@mantine/core';
import { hasErrorCode, isApiError, isUnexpected } from '../api';
import { i18n } from '../i18n';
import { meQueryKey } from './session';

declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: { silent?: boolean };
    mutationMeta: { silent?: boolean };
  }
}

const TOAST_ID = 'unexpected-error';

function showUnexpectedToast(retry?: () => void) {
  const message = i18n.t('errors.UNEXPECTED_ERROR');
  notifications.show({
    id: TOAST_ID,
    color: 'red',
    title: i18n.t('errors.toast.title'),
    message: retry ? (
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm">{message}</Text>
        <Button
          size="compact-sm"
          variant="light"
          onClick={() => {
            notifications.hide(TOAST_ID);
            retry();
          }}
        >
          {i18n.t('common.status.retry')}
        </Button>
      </Group>
    ) : (
      message
    ),
  });
}

/**
 * Global rules, for every query and mutation:
 *  - NOT_AUTHENTICATED anywhere: the session is gone. "me" becomes null and RequireAuth sends the
 *    person to /login.
 *  - Server or network failure: one toast, with "Try again" for queries.
 *  - Everything else (403, 404, 409, 422 ...) is a business answer that the screen shows itself.
 */
export function createQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        if (hasErrorCode(error, 'NOT_AUTHENTICATED')) {
          client.setQueryData(meQueryKey, null);
          return;
        }
        if (query.meta?.silent) return;
        if (isUnexpected(error)) showUnexpectedToast(() => void query.fetch());
      },
    }),
    mutationCache: new MutationCache({
      onError(error, _variables, _onMutateResult, mutation) {
        if (hasErrorCode(error, 'NOT_AUTHENTICATED')) {
          client.setQueryData(meQueryKey, null);
          return;
        }
        if (mutation.meta?.silent) return;
        if (isUnexpected(error)) showUnexpectedToast();
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (failureCount, error) =>
          failureCount < 2 && (!isApiError(error) || isUnexpected(error)),
      },
    },
  });
  return client;
}
