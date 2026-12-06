import { Anchor, Skeleton, Tabs } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { client, errorMessage, hasErrorCode, isApiError, unwrap, type Schemas } from '../../api';
import { Button, StatusBadge, StudentCard, type StatusKind } from '../../components';
import { i18n } from '../../i18n';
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

const recommendationsKey = (projectId: string) =>
  ['projects', projectId, 'teammates', 'recommendations'] as const;

/**
 * Find Teammates (Figma frame 13; REQ-14 – 17; SRS 3.2 Find Teammates, steps 1 – 3).
 * Two tabs on one route: Suggested (this PR) and Requests (?tab=requests, REQ-22 – 26, next PR).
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
    queryFn: () =>
      unwrap(
        client.GET('/projects/{projectId}/teammates/recommendations', {
          params: { path: { projectId } },
        }),
      ),
    meta: { silent: true }, // every answer is shown on this page (USE-5)
    retry: false,
  });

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
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
