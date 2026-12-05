import { Skeleton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Schemas } from '../../api';
import { Button, StudentCard } from '../../components';
import { RequestPill } from './RequestPill';
import { fetchMyRequests, messageOf, myRequestsKey } from './teammateQueries';

type Request = Schemas['TeammateRequest'];
type Group = 'received' | 'sent' | 'accepted' | 'history';

const newestFirst = (a: Request, b: Request) => b.createdAt.localeCompare(a.createdAt);

/**
 * Requests tab of Find Teammates (Figma frame 15; REQ-24 – 26; SRS 3.2 steps 8 – 10).
 * Readable in every state (2b: read-only after the lock). Accept / Decline / Cancel come with the next PR.
 */
export function RequestsTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: myRequestsKey(projectId),
    queryFn: () => fetchMyRequests(projectId),
    meta: { silent: true }, // every answer is shown on this page (USE-5)
    retry: false,
  });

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
  const all = [...received, ...sent].sort(newestFirst);
  const groups: Record<Group, Request[]> = {
    received: received.filter((r) => r.status === 'pending'),
    sent: sent.filter((r) => r.status === 'pending'),
    accepted: all.filter((r) => r.status === 'accepted'),
    history: all.filter((r) => r.status !== 'pending' && r.status !== 'accepted'),
  };

  return (
    <section className="ek-teammates-requests" aria-label={t('student.teammates.tabs.requests')}>
      {state === 'read_only' && (
        <div className="ek-teammates-notice" data-tone="neutral" role="status">
          <p>{t('errors.REQUESTS_CLOSED')}</p>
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
              <h2 id={`ek-requests-${group}`}>{t(`student.teammates.requests.groups.${group}`)}</h2>
              <ul className="ek-teammates-cards" aria-labelledby={`ek-requests-${group}`}>
                {groups[group].map((r) => (
                  <li key={r.id}>
                    <RequestCard request={r} />
                  </li>
                ))}
              </ul>
            </section>
          ))
      )}
    </section>
  );
}

/** Step 8: the other student's card (StudentCard fields only, SEC-3), the status pill, who sent it. */
function RequestCard({ request }: { request: Request }) {
  const { t } = useTranslation();
  const { studentId, fullName, skills, roles, sharedHours, sharedSlots } = request.other;
  return (
    <StudentCard
      student={{ studentId, fullName, skills, roles, sharedHours, sharedSlots }}
      status={<RequestPill status={request.status} />}
      actions={
        <p className="ek-request-note">
          {t(`student.teammates.requests.direction.${request.direction}`)}
        </p>
      }
    />
  );
}
