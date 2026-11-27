import type { ReactNode } from 'react';
import { Alert, Button, Center, Loader, Stack, Text } from '@mantine/core';
import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { errorMessage, isApiError } from '../api';
import { ForbiddenPage } from './pages/ForbiddenPage';
import { NotFoundPage } from './pages/NotFoundPage';

interface QueryBoundaryProps<T> {
  query: UseQueryResult<T>;
  /** Decides when the loaded data counts as "nothing to show". */
  isEmpty?: (data: T) => boolean;
  /** Already translated, and says what the person can do next (USE-5). */
  emptyMessage?: string;
  children: (data: T) => ReactNode;
}

/**
 * Every query shows three states (USE-5): loading, error with retry, and empty.
 *
 *   <QueryBoundary query={skills} isEmpty={(list) => list.length === 0} emptyMessage={t('...')}>
 *     {(list) => <SkillList skills={list} />}
 *   </QueryBoundary>
 */
export function QueryBoundary<T>({
  query,
  isEmpty,
  emptyMessage,
  children,
}: QueryBoundaryProps<T>) {
  const { t } = useTranslation();

  if (query.isPending) {
    return (
      <Center p="md" role="status" aria-live="polite">
        <Loader size="sm" aria-label={t('common.status.loading')} />
      </Center>
    );
  }

  if (query.isError) {
    const { error } = query;
    // A user who may not know a resource exists gets 404 (SEC-2); a wrong role gets 403.
    if (isApiError(error) && error.status === 404) return <NotFoundPage />;
    if (isApiError(error) && error.status === 403) return <ForbiddenPage />;
    return (
      <Alert color="red" role="alert">
        <Stack gap="xs" align="flex-start">
          <Text>{errorMessage(error)}</Text>
          <Button size="compact-sm" variant="light" onClick={() => void query.refetch()}>
            {t('common.status.retry')}
          </Button>
        </Stack>
      </Alert>
    );
  }

  if (isEmpty?.(query.data)) {
    return (
      <Alert color="gray" variant="light">
        {emptyMessage ?? t('common.status.empty')}
      </Alert>
    );
  }

  return <>{children(query.data)}</>;
}
