import { ActionIcon, Anchor, Button, Indicator, Popover, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { client, errorMessage, unwrap, unwrapEmpty, type Schemas } from '../api';
import { formatDateTime } from '../i18n/format';

const notificationsKey = ['notifications'] as const;
const REFRESH_MS = 30_000; // the unread count is refetched every 30 seconds

/** Where a notification leads, for the types whose page exists. The Inbox page gets the rest. */
function linkOf(item: Schemas['Notification']): string | null {
  if (!item.projectId) return null;
  if (item.type === 'teams_published' || item.type === 'team_changed')
    return `/student/projects/${item.projectId}/team`;
  return null;
}

function BellIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

/**
 * Bell with the unread count. The full panel (links per type) is a Sprint 5 task; this shows the
 * latest notifications by type and lets the person mark them all as read.
 */
export function NotificationBell() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [opened, { toggle, close }] = useDisclosure(false);
  const list = useQuery({
    queryKey: notificationsKey,
    queryFn: () => unwrap(client.GET('/notifications')),
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
    meta: { silent: true }, // a failed refresh must not interrupt the page
  });
  const markAll = useMutation({
    mutationFn: () => unwrapEmpty(client.POST('/notifications/read-all')),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationsKey }),
  });

  const unread = list.data?.unreadCount ?? 0;
  const label =
    unread > 0 ? t('notifications.bell.unread', { count: unread }) : t('notifications.bell.label');

  return (
    <Popover
      position="bottom-end"
      width={320}
      withinPortal
      opened={opened}
      onChange={(value) => (value ? undefined : close())}
      onDismiss={close}
    >
      <Popover.Target>
        <Indicator
          label={unread}
          disabled={unread === 0}
          size={16}
          offset={4}
          color="var(--color-danger-text)"
        >
          <ActionIcon
            variant="transparent"
            size="lg"
            aria-label={label}
            className="ek-header-icon"
            onClick={toggle}
            // Mantine closes on Escape only inside the dropdown; the focus stays here after a click.
            onKeyDown={(event) => {
              if (event.key === 'Escape') close();
            }}
          >
            <BellIcon />
          </ActionIcon>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          {list.isError && <Text size="sm">{errorMessage(list.error)}</Text>}
          {list.data && list.data.items.length === 0 && (
            <Text size="sm" c="dimmed">
              {t('notifications.bell.empty')}
            </Text>
          )}
          {list.data?.items.slice(0, 8).map((item) => {
            const to = linkOf(item);
            const text = t(`notifications.type.${item.type}`);
            return (
              <div key={item.id}>
                <Text size="sm" fw={item.readAt ? 400 : 600}>
                  {to ? (
                    <Anchor component={Link} to={to} onClick={close} inherit>
                      {text}
                    </Anchor>
                  ) : (
                    text
                  )}
                </Text>
                <Text size="xs" c="dimmed">
                  {formatDateTime(item.createdAt)}
                </Text>
              </div>
            );
          })}
          {unread > 0 && (
            <Button
              size="compact-sm"
              variant="light"
              loading={markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              {t('notifications.bell.markAllRead')}
            </Button>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
