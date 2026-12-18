import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { client, unwrap, type Schemas } from '../../api';
import { formatDateTime } from '../../i18n/format';

// Notifications (REQ-7): the bell's popover and the student's Inbox (frame 07) read the same list.

export type Notification = Schemas['Notification'];

export const notificationsKey = ['notifications'] as const;
const REFRESH_MS = 30_000; // the unread count is refetched every 30 seconds

export function useNotifications() {
  return useQuery({
    queryKey: notificationsKey,
    queryFn: () => unwrap(client.GET('/notifications')),
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
    meta: { silent: true }, // a failed refresh must not interrupt the page
  });
}

/** Where a notification leads on the student's side: the page of the project it is about. */
export function linkOf(item: Notification): string | null {
  if (!item.projectId) return null;
  const base = `/student/projects/${item.projectId}`;
  switch (item.type) {
    case 'added_to_project':
    case 'lock_date_changed':
      return `${base}/requirements`;
    case 'teams_published':
    case 'team_changed':
      return `${base}/team`;
    default: // request_*
      return `${base}/teammates?tab=requests`;
  }
}

/** The sentence of a notification with its payload, e.g. "Ali Demir accepted your request". */
export function messageOf(item: Notification, t: TFunction): string {
  const { projectTitle, otherStudentName, newLockAt, teamNumber } = item.payload;
  const name = otherStudentName ?? t('notifications.inbox.someone');
  switch (item.type) {
    case 'lock_date_changed':
      return newLockAt
        ? t('notifications.inbox.message.lock_date_changed', { date: formatDateTime(newLockAt) })
        : t('notifications.type.lock_date_changed');
    case 'teams_published':
    case 'team_changed':
      return teamNumber !== undefined
        ? t(`notifications.inbox.message.${item.type}`, { number: teamNumber })
        : t(`notifications.type.${item.type}`);
    case 'added_to_project':
      return t('notifications.inbox.message.added_to_project', { project: projectTitle });
    default:
      return t(`notifications.inbox.message.${item.type}`, { name });
  }
}
