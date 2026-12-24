import { Group, Skeleton, VisuallyHidden } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { client, errorMessage, unwrapEmpty } from '../../api';
import { Button, ButtonLink } from '../../components';
import { formatDateTime, istanbulDay } from '../../i18n/format';
import {
  linkOf,
  messageOf,
  notificationsKey,
  useNotifications,
  type Notification,
} from './notifications';
import './inbox.css';

/**
 * Inbox (Figma frame 07, REQ-7): every notification, newest first, grouped Today / Earlier (Istanbul
 * days). Unread ones stand out; opening one marks it as read and goes to the page of its project.
 * A received request has "Review" and published teams "See team" on the row (#139). "Mark all as
 * read" clears the rest.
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
          groupByDay(list.data.items).map(({ key, items }) => (
            <section key={key} className="ek-inbox-group">
              <h2 id={`ek-inbox-${key}`}>{t(`notifications.inbox.groups.${key}`)}</h2>
              <ul className="ek-inbox-list" aria-labelledby={`ek-inbox-${key}`}>
                {items.map((item) => (
                  <InboxItem key={item.id} item={item} onOpen={() => markOne.mutate(item.id)} />
                ))}
              </ul>
            </section>
          ))
        ))}
    </div>
  );
}

/** Today and Earlier, in the order of the list (newest first); a group without items is left out. */
function groupByDay(items: readonly Notification[]) {
  const today = istanbulDay(new Date());
  const groups = [
    { key: 'today' as const, items: items.filter((item) => istanbulDay(item.createdAt) === today) },
    {
      key: 'earlier' as const,
      items: items.filter((item) => istanbulDay(item.createdAt) !== today),
    },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/** The inline action of frame 07: answer a request, or open the published team. */
function actionOf(item: Notification): 'review' | 'seeTeam' | null {
  if (item.type === 'request_received') return 'review';
  if (item.type === 'teams_published') return 'seeTeam';
  return null;
}

function InboxItem({ item, onOpen }: { item: Notification; onOpen: () => void }) {
  const { t } = useTranslation();
  const to = linkOf(item);
  const unread = item.readAt === null;
  const message = messageOf(item, t);
  const action = to ? actionOf(item) : null;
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
      {action && to && (
        <div className="ek-inbox-action">
          <ButtonLink
            to={to}
            kind={unread ? 'primary' : 'secondary'}
            size="compact-sm"
            onClick={unread ? onOpen : undefined}
            aria-label={t('notifications.inbox.actionOf', {
              action: t(`notifications.inbox.actions.${action}`),
              message,
            })}
          >
            {t(`notifications.inbox.actions.${action}`)}
          </ButtonLink>
        </div>
      )}
    </li>
  );
}
