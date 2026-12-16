import { Group, Skeleton, VisuallyHidden } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { client, errorMessage, unwrapEmpty } from '../../api';
import { Button } from '../../components';
import { formatDateTime } from '../../i18n/format';
import {
  linkOf,
  messageOf,
  notificationsKey,
  useNotifications,
  type Notification,
} from './notifications';
import './inbox.css';

/**
 * Inbox (Figma frame 07, REQ-7): every notification, newest first. Unread ones stand out; opening
 * one marks it as read and goes to the page of its project. "Mark all as read" clears the rest.
 */
export function InboxPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const list = useNotifications();
  const refresh = () => queryClient.invalidateQueries({ queryKey: notificationsKey });

  const markAll = useMutation({
    meta: { silent: true },
    mutationFn: () => unwrapEmpty(client.POST('/notifications/read-all')),
    onSettled: refresh,
  });
  const markOne = useMutation({
    meta: { silent: true }, // the page it leads to opens anyway; the dot stays until next time
    mutationFn: (id: string) =>
      unwrapEmpty(
        client.POST('/notifications/{notificationId}/read', {
          params: { path: { notificationId: id } },
        }),
      ),
    onSettled: refresh,
  });

  const unread = list.data?.unreadCount ?? 0;

  return (
    <div className="ek-inbox">
      <header className="ek-inbox-head">
        <div>
          <h1>{t('notifications.inbox.title')}</h1>
          {list.isSuccess && (
            <p className="ek-inbox-muted">
              {unread > 0
                ? t('notifications.bell.unread', { count: unread })
                : t('notifications.inbox.allRead')}
            </p>
          )}
        </div>
        {unread > 0 && (
          <Button kind="secondary" loading={markAll.isPending} onClick={() => markAll.mutate()}>
            {t('notifications.bell.markAllRead')}
          </Button>
        )}
      </header>

      {markAll.isError && (
        <div className="ek-inbox-notice" role="alert">
          <p>{errorMessage(markAll.error)}</p>
        </div>
      )}

      {list.isPending && (
        <div className="ek-inbox-list" role="status" aria-label={t('common.status.loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={64} radius="lg" />
          ))}
        </div>
      )}

      {list.isError && (
        <div className="ek-inbox-notice" role="alert">
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <p>{errorMessage(list.error)}</p>
            <Button
              kind="secondary"
              size="compact-sm"
              loading={list.isFetching}
              onClick={() => void list.refetch()}
            >
              {t('common.status.retry')}
            </Button>
          </Group>
        </div>
      )}

      {list.isSuccess &&
        (list.data.items.length === 0 ? (
          <p className="ek-inbox-empty">{t('notifications.bell.empty')}</p>
        ) : (
          <ul className="ek-inbox-list" aria-label={t('notifications.inbox.title')}>
            {list.data.items.map((item) => (
              <InboxItem key={item.id} item={item} onOpen={() => markOne.mutate(item.id)} />
            ))}
          </ul>
        ))}
    </div>
  );
}

function InboxItem({ item, onOpen }: { item: Notification; onOpen: () => void }) {
  const { t } = useTranslation();
  const to = linkOf(item);
  const unread = item.readAt === null;
  const message = messageOf(item, t);
  return (
    <li className="ek-inbox-item" data-unread={unread || undefined}>
      <span className="ek-inbox-dot" aria-hidden="true" />
      <div className="ek-inbox-text">
        <p className="ek-inbox-message">
          {to ? (
            <Link to={to} onClick={unread ? onOpen : undefined}>
              {message}
            </Link>
          ) : (
            message
          )}
          {unread && <VisuallyHidden>, {t('notifications.inbox.unread')}</VisuallyHidden>}
        </p>
        <p className="ek-inbox-muted">
          {item.payload.projectTitle} · {formatDateTime(item.createdAt)}
        </p>
      </div>
    </li>
  );
}
