import { Anchor, Skeleton, Tabs } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { errorMessage, hasErrorCode, isApiError, type Schemas } from '../../api';
import { Button, ButtonLink, StudentCard } from '../../components';
import { NotAvailable } from './MyTeamPage';
import { RequestPill } from './RequestPill';
import { RequestsTab } from './RequestsTab';
import { useStudentProject } from './requirements';
import {
  fetchMyRequests,
  fetchRecommendations,
  messageOf,
  myRequestsKey,
  recommendationsKey,
  sendRequest,
} from './teammateQueries';
import { useAnnouncer } from './useAnnouncer';
import './teammates.css';

type Tab = 'suggested' | 'requests';

/** Refused after sending: shown on that card, word for word (5c, 5d, 5e). */
const CARD_CODES = [
  'RECEIVER_FULL',
  'RECEIVER_PROFILE_INCOMPLETE',
  'REQUEST_RESEND_NOT_ALLOWED',
] as const;

/**
 * Find Teammates (Figma frames 13, 15; REQ-14 – 26; SRS 3.2 Find Teammates, steps 1 – 10).
 * Two tabs on one route: Suggested and Requests (?tab=requests). Only the open tab is mounted, fresh per project.
 */
export function FindTeammatesPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const tab: Tab = search.get('tab') === 'requests' ? 'requests' : 'suggested';
  // What just happened, for screen readers: on screen the card's pill or group changes.
  const { region, announce } = useAnnouncer();
  // 404 NOT_FOUND (contract: "not found, or not yours to see"): removed from the class list, e.g.
  // after opening a request_withdrawn notice (Anissa, 9 Dec). Same "not available" as My Team.
  const project = useStudentProject(id);
  const [gone, setGone] = useState(false);
  const onGone = useCallback(() => setGone(true), []);

  if (gone || hasErrorCode(project.error, 'NOT_FOUND')) return <NotAvailable />;

  return (
    <div className="ek-teammates">
      <Anchor component={Link} to="/student" size="sm" className="ek-teammates-link">
        {t('student.profile.back')}
      </Anchor>
      <h1>{t('student.teammates.title')}</h1>
      {region}
      <Tabs
        value={tab}
        onChange={(value) => setSearch(value === 'requests' ? { tab: 'requests' } : {})}
      >
        <Tabs.List>
          <Tabs.Tab value="suggested">{t('student.teammates.tabs.suggested')}</Tabs.Tab>
          <Tabs.Tab value="requests">{t('student.teammates.tabs.requests')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="suggested" pt="lg">
          {tab === 'suggested' && (
            <Suggested key={id} projectId={id} onDone={announce} onGone={onGone} />
          )}
        </Tabs.Panel>
        <Tabs.Panel value="requests" pt="lg">
          {tab === 'requests' && (
            <RequestsTab key={id} projectId={id} onDone={announce} onGone={onGone} />
          )}
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}

function Suggested({
  projectId,
  onDone,
  onGone,
}: {
  projectId: string;
  onDone: (message: string) => void;
  /** 404 NOT_FOUND: no longer on this project; the page shows "not available". */
  onGone: () => void;
}) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: recommendationsKey(projectId),
    queryFn: () => fetchRecommendations(projectId),
    meta: { silent: true }, // every answer is shown on this page (USE-5)
    retry: false,
  });
  const notFound = hasErrorCode(query.error, 'NOT_FOUND');
  useEffect(() => {
    if (notFound) onGone();
  }, [notFound, onGone]);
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
    if (notFound) return null; // the page shows "not available"
    // 2a: Find Teammates is off for this project.
    if (hasErrorCode(error, 'REQUESTS_OFF'))
      return <p className="ek-teammates-empty">{t('student.teammates.off')}</p>;
    // 2b: after the lock date: read-only, no list; the requests stay visible.
    if (hasErrorCode(error, 'REQUESTS_CLOSED'))
      return (
        <div className="ek-teammates-notice" data-tone="caution" role="status">
          <p>{t('errors.REQUESTS_CLOSED')}</p>
          <Anchor component={Link} to="?tab=requests" className="ek-teammates-link">
            {t('student.teammates.seeRequests')}
          </Anchor>
        </div>
      );
    // 2c: the student's own profile is incomplete.
    if (hasErrorCode(error, 'PROFILE_INCOMPLETE'))
      return (
        <div className="ek-teammates-empty">
          <p>{t('student.teammates.incomplete')}</p>
          {/* A link (it navigates), with the primary button's look (review on #66). */}
          <ButtonLink to="/student/profile">{t('student.teammates.goToProfile')}</ButtonLink>
        </div>
      );
    // 3b: anything else: the reason and Try again.
    return (
      <div className="ek-teammates-notice" data-tone="negative" role="alert">
        <p>{messageOf(error)}</p>
        <Button kind="secondary" onClick={() => void query.refetch()} loading={query.isFetching}>
          {t('student.profile.retry')}
        </Button>
      </div>
    );
  }

  const { linksUsed, maxLinks, recommendations } = query.data;
  return (
    <section className="ek-teammates-suggested" aria-label={t('student.teammates.tabs.suggested')}>
      <h2 className="ek-sr-only">{t('student.teammates.tabs.suggested')}</h2>
      {/* REQ-19, 5b: the student's own limit. Never a classmate's (REQ-20). */}
      {atMax && pendingReceived !== undefined && (
        <div className="ek-teammates-notice" data-tone="caution" role="status">
          <p>
            {pendingReceived > 0
              ? t('errors.LINK_LIMIT_SELF', { pendingReceived, count: pendingReceived })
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
            <li key={r.studentId} tabIndex={-1}>
              <StudentCard
                student={{
                  studentId: r.studentId,
                  fullName: r.fullName,
                  skills: r.skills,
                  roles: r.roles,
                  sharedHours: r.sharedHours,
                  sharedSlots: r.sharedSlots,
                }}
                status={r.requestStatus && <RequestPill status={r.requestStatus} />}
                actions={
                  // No button at the limit (the banner says why) or when a request exists (the pill says it).
                  !atMax && r.sendBlockedReason !== 'REQUEST_ALREADY_EXISTS' ? (
                    <SendAction
                      projectId={projectId}
                      student={r}
                      onLimit={(count) => setLimitHit(count)}
                      onSent={() => setLimitHit(null)}
                      onDone={onDone}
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
  onDone,
}: {
  projectId: string;
  student: Schemas['Recommendation'];
  onLimit: (pendingReceived: number) => void;
  onSent: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const root = useRef<HTMLDivElement>(null);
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
      const card = root.current?.closest('li');
      onSent();
      await refresh();
      // The button is gone, the pill says Pending: say it, and keep the keyboard on this card.
      onDone(t('student.teammates.requests.done.sent', { name: student.fullName }));
      card?.focus({ preventScroll: true });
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
    <div className="ek-send" ref={root}>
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
