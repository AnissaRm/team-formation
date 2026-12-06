import { Anchor, Skeleton, Tabs } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { errorMessage, hasErrorCode, isApiError, type Schemas } from '../../api';
import { Button, StatusBadge, StudentCard, type StatusKind } from '../../components';
import { i18n } from '../../i18n';
import {
  fetchMyRequests,
  fetchRecommendations,
  myRequestsKey,
  recommendationsKey,
  sendRequest,
} from './teammateQueries';
import './teammates.css';

type Tab = 'suggested' | 'requests';

const STATUS_KIND: Record<Schemas['RequestStatus'], StatusKind> = {
  pending: 'neutral', // with a clock icon (Fig 4.2 review, DRAFT_7)
  accepted: 'positive',
  declined: 'negative',
  cancelled: 'neutral',
  expired: 'neutral',
  withdrawn: 'neutral',
};

/** Refused after sending: shown on that card, word for word (5c, 5d, 5e). */
const CARD_CODES = [
  'RECEIVER_FULL',
  'RECEIVER_PROFILE_INCOMPLETE',
  'REQUEST_RESEND_NOT_ALLOWED',
] as const;

/** errors.<CODE>, or INTERNAL_ERROR when the code has no text (network failures have NETWORK_ERROR). */
const messageOf = (error: unknown) =>
  isApiError(error) && i18n.exists(`errors.${error.code}`)
    ? errorMessage(error)
    : i18n.t('errors.INTERNAL_ERROR');

/**
 * Find Teammates (Figma frame 13; REQ-14 – 23, 26; SRS 3.2 Find Teammates, steps 1 – 7).
 * Two tabs on one route: Suggested and Requests (?tab=requests, REQ-24 – 26, next PR).
 */
export function FindTeammatesPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const tab: Tab = search.get('tab') === 'requests' ? 'requests' : 'suggested';

  return (
    <div className="ek-teammates">
      <Anchor component={Link} to="/student" size="sm">
        {t('student.profile.back')}
      </Anchor>
      <h1>{t('student.teammates.title')}</h1>
      <Tabs
        value={tab}
        onChange={(value) => setSearch(value === 'requests' ? { tab: 'requests' } : {})}
      >
        <Tabs.List>
          <Tabs.Tab value="suggested">{t('student.teammates.tabs.suggested')}</Tabs.Tab>
          <Tabs.Tab value="requests">{t('student.teammates.tabs.requests')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="suggested" pt="lg">
          <Suggested projectId={id} />
        </Tabs.Panel>
        <Tabs.Panel value="requests" pt="lg">
          {null /* Requests (REQ-22 – 26) come with the next PR */}
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}

function Suggested({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: recommendationsKey(projectId),
    queryFn: () => fetchRecommendations(projectId),
    meta: { silent: true }, // every answer is shown on this page (USE-5)
    retry: false,
  });
  // 5b: pendingReceived from a LINK_LIMIT_SELF answer to a send.
  const [limitHit, setLimitHit] = useState<number | null>(null);
  const atMax =
    limitHit !== null ||
    Boolean(query.data?.recommendations.some((r) => r.sendBlockedReason === 'LINK_LIMIT_SELF'));
  // Before sending, the recommendations don't say how many requests wait for an answer.
  const requests = useQuery({
    queryKey: myRequestsKey(projectId),
    queryFn: () => fetchMyRequests(projectId),
    enabled: atMax && limitHit === null,
    meta: { silent: true },
  });
  const pendingReceived =
    limitHit ?? requests.data?.received.filter((r) => r.status === 'pending').length;

  if (query.isPending) {
    return (
      <div className="ek-teammates-cards" role="status" aria-label={t('student.teammates.loading')}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={260} radius="lg" />
        ))}
      </div>
    );
  }

  if (query.isError) {
    const { error } = query;
    // 2a: Find Teammates is off for this project.
    if (hasErrorCode(error, 'REQUESTS_OFF'))
      return <p className="ek-teammates-empty">{t('student.teammates.off')}</p>;
    // 2b: after the lock date: read-only, no list; the requests stay visible.
    if (hasErrorCode(error, 'REQUESTS_CLOSED'))
      return (
        <div className="ek-teammates-notice" data-tone="caution" role="status">
          <p>{t('errors.REQUESTS_CLOSED')}</p>
          <Anchor component={Link} to="?tab=requests">
            {t('student.teammates.seeRequests')}
          </Anchor>
        </div>
      );
    // 2c: the student's own profile is incomplete.
    if (hasErrorCode(error, 'PROFILE_INCOMPLETE'))
      return (
        <div className="ek-teammates-empty">
          <p>{t('student.teammates.incomplete')}</p>
          <Button onClick={() => void navigate('/student/profile')}>
            {t('student.teammates.goToProfile')}
          </Button>
        </div>
      );
    // 3b: anything else: the reason and Try again.
    const known = isApiError(error) && i18n.exists(`errors.${error.code}`);
    return (
      <div className="ek-teammates-notice" data-tone="negative" role="alert">
        <p>{known ? errorMessage(error) : t('errors.INTERNAL_ERROR')}</p>
        <Button kind="secondary" onClick={() => void query.refetch()} loading={query.isFetching}>
          {t('student.profile.retry')}
        </Button>
      </div>
    );
  }

  const { linksUsed, maxLinks, recommendations } = query.data;
  return (
    <section className="ek-teammates-suggested" aria-label={t('student.teammates.tabs.suggested')}>
      {/* REQ-19, 5b: the student's own limit. Never a classmate's (REQ-20). */}
      {atMax && pendingReceived !== undefined && (
        <div className="ek-teammates-notice" data-tone="caution" role="status">
          <p>
            {pendingReceived > 0
              ? t('errors.LINK_LIMIT_SELF', { pendingReceived })
              : t('student.teammates.linksFull')}
          </p>
        </div>
      )}
      <div className="ek-teammates-intro">
        <p>{t('student.teammates.subtitle')}</p>
        {/* REQ-17: only the student's own count, never a classmate's (REQ-20). */}
        <p className="ek-teammates-links">
          <span>{t('student.teammates.links')}</span>{' '}
          <strong>{t('student.teammates.linksCount', { used: linksUsed, max: maxLinks })}</strong>
        </p>
      </div>
      {recommendations.length === 0 ? (
        // 3a: nobody else in the class has a complete profile yet.
        <p className="ek-teammates-empty">{t('student.teammates.empty')}</p>
      ) : (
        <ul className="ek-teammates-cards" aria-label={t('student.teammates.tabs.suggested')}>
          {/* Server order: best fit first (REQ-16). Only the card fields are passed on (SEC-3). */}
          {recommendations.map((r) => (
            <li key={r.studentId}>
              <StudentCard
                student={{
                  studentId: r.studentId,
                  fullName: r.fullName,
                  skills: r.skills,
                  roles: r.roles,
                  sharedHours: r.sharedHours,
                  sharedSlots: r.sharedSlots,
                }}
                status={
                  r.requestStatus && (
                    <StatusBadge
                      kind={STATUS_KIND[r.requestStatus]}
                      icon={r.requestStatus === 'pending' ? 'clock' : undefined}
                      label={t(`student.teammates.status.${r.requestStatus}`)}
                    />
                  )
                }
                actions={
                  // No button at the limit (the banner says why) or when a request exists (the pill says it).
                  !atMax && r.sendBlockedReason !== 'REQUEST_ALREADY_EXISTS' ? (
                    <SendAction
                      projectId={projectId}
                      student={r}
                      onLimit={(count) => setLimitHit(count)}
                      onSent={() => setLimitHit(null)}
                    />
                  ) : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Steps 4 – 7 (REQ-18 – 23, REQ-26): one request to one classmate. */
function SendAction({
  projectId,
  student,
  onLimit,
  onSent,
}: {
  projectId: string;
  student: Schemas['Recommendation'];
  onLimit: (pendingReceived: number) => void;
  onSent: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sending = useRef(false); // a double click sends one request (REL-2, 5f)
  // REL-3: show what the server has now: the Pending pill and the new link count (step 7).
  const refresh = () =>
    Promise.all([
      queryClient.refetchQueries({ queryKey: recommendationsKey(projectId), exact: true }),
      queryClient.invalidateQueries({ queryKey: myRequestsKey(projectId), exact: true }),
    ]);
  const send = useMutation({
    mutationFn: () => sendRequest(projectId, student.studentId),
    meta: { silent: true },
    onSuccess: async () => {
      onSent();
      await refresh();
    },
    onError: async (error) => {
      if (hasErrorCode(error, 'LINK_LIMIT_SELF'))
        onLimit(Number(isApiError(error) ? (error.details.pendingReceived ?? 0) : 0));
      // 5a: closed meanwhile: the refetch shows the 2b state. 5b: the cards lose their buttons.
      if (hasErrorCode(error, 'REQUESTS_CLOSED') || hasErrorCode(error, 'LINK_LIMIT_SELF'))
        return refresh();
      // 6a: not saved, nothing counted; the button works again.
      if (!CARD_CODES.some((code) => hasErrorCode(error, code)))
        notifications.show({ color: 'red', message: messageOf(error) });
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const resendBlocked = student.sendBlockedReason === 'REQUEST_RESEND_NOT_ALLOWED'; // 5e
  const cardError = CARD_CODES.some((code) => hasErrorCode(send.error, code)) ? send.error : null;
  const message = resendBlocked
    ? t('errors.REQUEST_RESEND_NOT_ALLOWED')
    : cardError && errorMessage(cardError);

  return (
    <div className="ek-send">
      <Button
        aria-label={t('student.teammates.sendTo', { name: student.fullName })}
        disabled={resendBlocked}
        loading={send.isPending}
        onClick={() => {
          if (sending.current) return;
          sending.current = true;
          send.mutate();
        }}
      >
        {t('student.teammates.sendRequest')}
      </Button>
      <p className="ek-send-message" role="status" aria-live="polite">
        {message || null}
      </p>
    </div>
  );
}
