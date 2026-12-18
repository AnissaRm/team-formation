import { Group, Modal, Skeleton, VisuallyHidden } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasErrorCode, type Schemas } from '../../api';
import { Button, StudentCard } from '../../components';
import { APP_TIME_ZONE } from '../../i18n/format';
import { RequestPill } from './RequestPill';
import {
  answerRequest,
  fetchMyRequests,
  messageOf,
  myRequestsKey,
  recommendationsKey,
  type RequestAction,
} from './teammateQueries';

type Request = Schemas['TeammateRequest'];
type Group = 'received' | 'sent' | 'accepted' | 'history';

const newestFirst = (a: Request, b: Request) => b.createdAt.localeCompare(a.createdAt);

/** "20 Nov" / "20 Kas" in Istanbul time (D18). */
const dayMonth = (iso: string, language: string) =>
  new Intl.DateTimeFormat(language === 'tr' ? 'tr-TR' : 'en-GB', {
    timeZone: APP_TIME_ZONE,
    day: 'numeric',
    month: 'short',
  }).format(new Date(iso));

/**
 * Requests tab of Find Teammates (Figma frame 15; REQ-24 – 26; SRS 3.2 steps 8 – 10).
 * Readable in every state; answers only while Find Teammates is open (2b: read-only after the lock).
 */
export function RequestsTab({
  projectId,
  onDone,
  onGone,
}: {
  projectId: string;
  /** Says what was done, for screen readers. */
  onDone: (message: string) => void;
  /** 404 NOT_FOUND: no longer on this project; the page shows "not available". */
  onGone: () => void;
}) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: myRequestsKey(projectId),
    queryFn: () => fetchMyRequests(projectId),
    meta: { silent: true }, // every answer is shown on this page (USE-5)
    retry: false,
  });
  // A removed student opening a request_withdrawn notice lands here (Anissa, 9 Dec).
  const notFound = hasErrorCode(query.error, 'NOT_FOUND');
  useEffect(() => {
    if (notFound) onGone();
  }, [notFound, onGone]);
  // 7b, 9b, 9c: the request was answered, cancelled or expired meanwhile.
  const [notPending, setNotPending] = useState(false);
  const section = useRef<HTMLElement>(null);

  if (query.isPending)
    return (
      <div
        className="ek-teammates-cards"
        role="status"
        aria-label={t('student.teammates.requests.loading')}
      >
        {[0, 1].map((i) => (
          <Skeleton key={i} height={220} radius="lg" />
        ))}
      </div>
    );

  if (notFound) return null; // the page shows "not available"

  if (query.isError)
    return (
      <div className="ek-teammates-notice" data-tone="negative" role="alert">
        <p>{messageOf(query.error)}</p>
        <Button kind="secondary" onClick={() => void query.refetch()} loading={query.isFetching}>
          {t('student.profile.retry')}
        </Button>
      </div>
    );

  const { state, linksUsed, maxLinks, sent, received } = query.data;
  // 2a: Find Teammates is off for this project.
  if (state === 'off') return <p className="ek-teammates-empty">{t('student.teammates.off')}</p>;
  const readOnly = state === 'read_only';
  const all = [...received, ...sent].sort(newestFirst);
  const groups: Record<Group, Request[]> = {
    received: received.filter((r) => r.status === 'pending'),
    sent: sent.filter((r) => r.status === 'pending'),
    accepted: all.filter((r) => r.status === 'accepted'),
    history: all.filter((r) => r.status !== 'pending' && r.status !== 'accepted'),
  };

  return (
    <section
      ref={section}
      tabIndex={-1}
      className="ek-teammates-requests"
      aria-label={t('student.teammates.tabs.requests')}
    >
      {readOnly && (
        <div className="ek-teammates-notice" data-tone="neutral" role="status">
          <p>{t('errors.REQUESTS_CLOSED')}</p>
        </div>
      )}
      {notPending && (
        <div className="ek-teammates-notice" data-tone="info" role="status">
          <p>{t('errors.REQUEST_NOT_PENDING')}</p>
        </div>
      )}
      {maxLinks !== null && (
        // REQ-17: only the student's own count, never a classmate's (REQ-20).
        <p className="ek-teammates-links">
          <span>{t('student.teammates.links')}</span>{' '}
          <strong>{t('student.teammates.linksCount', { used: linksUsed, max: maxLinks })}</strong>
        </p>
      )}
      {all.length === 0 ? (
        <p className="ek-teammates-empty">{t('student.teammates.requests.empty')}</p>
      ) : (
        (Object.keys(groups) as Group[])
          .filter((group) => groups[group].length > 0)
          .map((group) => (
            <section key={group} className="ek-requests-group">
              <h2>
                <span id={`ek-requests-${group}`}>
                  {t(`student.teammates.requests.groups.${group}`)}
                </span>
                {group === 'received' && ' '}
                {group === 'received' && (
                  // Figma frame 15: the count as a small neutral pill next to the heading.
                  <span className="ek-count-pill">
                    <span aria-hidden="true">{groups.received.length}</span>
                    <VisuallyHidden>
                      {t('student.teammates.requests.waitingCount', {
                        count: groups.received.length,
                      })}
                    </VisuallyHidden>
                  </span>
                )}
              </h2>
              <ul className="ek-teammates-cards" aria-labelledby={`ek-requests-${group}`}>
                {groups[group].map((r) => (
                  <li key={r.id}>
                    <RequestCard
                      request={r}
                      projectId={projectId}
                      readOnly={readOnly}
                      onNotPending={() => setNotPending(true)}
                      onAnswered={() => setNotPending(false)}
                      onDone={(message) => {
                        onDone(message);
                        // The card moved to another group and its buttons are gone.
                        section.current?.focus({ preventScroll: true });
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))
      )}
    </section>
  );
}

interface RequestCardProps {
  request: Request;
  projectId: string;
  readOnly: boolean;
  onNotPending: () => void;
  onAnswered: () => void;
  onDone: (message: string) => void;
}

/** Step 8: the other student's card (StudentCard fields only, SEC-3), the status pill, the actions. */
function RequestCard({ request, readOnly, ...rest }: RequestCardProps) {
  const { t, i18n } = useTranslation();
  const { studentId, fullName, skills, roles, sharedHours, sharedSlots } = request.other;
  const date = dayMonth(request.answeredAt ?? request.createdAt, i18n.language);
  // A pending request I received says when it arrived (review on #69).
  const when =
    request.direction === 'received' && request.status === 'pending' ? 'received' : request.status;
  const dated = t(`student.teammates.requests.dated.${when}`, { date });
  // REQ-22: after my declined or cancelled request, only the classmate can send a new one.
  const onlyThey =
    request.direction === 'sent' &&
    (request.status === 'declined' || request.status === 'cancelled');
  return (
    <StudentCard
      student={{ studentId, fullName, skills, roles, sharedHours, sharedSlots }}
      status={<RequestPill status={request.status} />}
      actions={
        <div className="ek-request-footer">
          <p className="ek-request-note">
            {onlyThey ? t('student.teammates.requests.onlyThey', { dated, name: fullName }) : dated}
          </p>
          {request.status === 'pending' && !readOnly && (
            <RequestActions request={request} {...rest} />
          )}
        </div>
      }
    />
  );
}

/** Accept / Decline (steps 9, 9a; REQ-24) or Cancel (7a; REQ-25). */
function RequestActions({
  request,
  projectId,
  onNotPending,
  onAnswered,
  onDone,
}: Omit<RequestCardProps, 'readOnly'>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const name = request.other.fullName;
  const busy = useRef(false); // one answer per click (REL-2)
  // REQ-22: after a decline or a cancel, no new request in that direction, so ask first.
  const [confirming, setConfirming] = useState<'decline' | 'cancel' | null>(null);
  // REL-3: show what the server has now, here and on the Suggested tab.
  const refresh = () =>
    Promise.all([
      queryClient.refetchQueries({ queryKey: myRequestsKey(projectId), exact: true }),
      queryClient.invalidateQueries({ queryKey: recommendationsKey(projectId), exact: true }),
    ]);
  const answer = useMutation({
    mutationFn: (action: RequestAction) => answerRequest(request.id, action),
    meta: { silent: true },
    onSuccess: async (_request, action) => {
      onAnswered();
      await refresh();
      onDone(t(`student.teammates.requests.done.${action}`, { name }));
    },
    onError: async (error) => {
      // 7b, 9b, 9c: no second answer; the refetch shows the current status.
      if (hasErrorCode(error, 'REQUEST_NOT_PENDING')) onNotPending();
      // Closed or off meanwhile: the refetch shows the read-only or off state.
      if (
        (['REQUEST_NOT_PENDING', 'REQUESTS_CLOSED', 'REQUESTS_OFF'] as const).some((c) =>
          hasErrorCode(error, c),
        )
      )
        return refresh();
      // 7c, 10a: not saved; the request stays Pending and the button works again.
      notifications.show({ color: 'red', message: messageOf(error) });
    },
    onSettled: () => {
      busy.current = false;
      setConfirming(null);
    },
  });
  const run = (action: RequestAction) => () => {
    if (busy.current) return;
    busy.current = true;
    answer.mutate(action);
  };
  const running = answer.isPending ? answer.variables : null;
  const confirm = confirming && (
    <Modal
      opened
      onClose={() => !answer.isPending && setConfirming(null)}
      title={t(`student.teammates.requests.confirm.${confirming}Title`, { name })}
      classNames={{ title: 'ek-request-confirm-title', close: 'ek-request-confirm-close' }}
      closeButtonProps={{ 'aria-label': t('student.teammates.requests.confirm.close') }}
    >
      <p className="ek-request-confirm">
        {t(`student.teammates.requests.confirm.${confirming}Body`, { name })}
      </p>
      <Group justify="flex-end" gap="sm">
        <Button kind="secondary" onClick={() => setConfirming(null)} disabled={answer.isPending}>
          {t('student.teammates.requests.confirm.keep')}
        </Button>
        <Button kind="danger" onClick={run(confirming)} loading={answer.isPending}>
          {t(`student.teammates.requests.confirm.${confirming}Confirm`)}
        </Button>
      </Group>
    </Modal>
  );

  if (request.direction === 'sent')
    return (
      <>
        <Button
          kind="secondary"
          aria-label={t('student.teammates.requests.cancelTo', { name })}
          loading={running === 'cancel'}
          onClick={() => setConfirming('cancel')}
        >
          {t('student.teammates.requests.cancel')}
        </Button>
        {confirm}
      </>
    );
  return (
    <div className="ek-request-actions">
      <Button
        kind="secondary"
        aria-label={t('student.teammates.requests.declineFrom', { name })}
        loading={running === 'decline'}
        disabled={running === 'accept'}
        onClick={() => setConfirming('decline')}
      >
        {t('student.teammates.requests.decline')}
      </Button>
      {/* Step 9: allowed even at my maximum (accepting doesn't add a link). */}
      <Button
        aria-label={t('student.teammates.requests.acceptFrom', { name })}
        loading={running === 'accept'}
        disabled={running === 'decline'}
        onClick={run('accept')}
      >
        {t('student.teammates.requests.accept')}
      </Button>
      {confirm}
    </div>
  );
}
