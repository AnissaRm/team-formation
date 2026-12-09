import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { db, nextId } from './db';

type Schemas = components['schemas'];

// Mock answers for Approve & Publish Teams (SRS 3.2, REQ-63 – 66): GET publication-check and
// POST publish, as in docs/api/openapi.yaml. The real rules are on the server; statuses come
// from the draft's TeamEvaluation, never recomputed here.
//
// Test values:
//   unplaced students (added after generation) block publication (REQ-63);
//   every team with a size, weak/missing skill or not_met criterion gives warnings (REQ-64).
//   not_on_class_list and in_two_teams never happen in the mock: removing a student also
//   removes them from their team. Tests that need them answer the check themselves.

const api = (path: string) => `*/api/v1${path}`;

function json<T extends Record<string, unknown>>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

function error(status: number, code: Schemas['ErrorCode']): Response {
  return json<Schemas['Error']>({ error: { code } }, status);
}

const missingCsrfHeader = (request: Request) => request.headers.get('X-Requested-With') !== 'fetch';

function ownProject(projectId: string) {
  return db.session?.role === 'instructor' ? db.projectDetails[projectId] : undefined;
}

/** REQ-64: one warning per team and criterion that is not met (team size included, 4a). */
export function warningsOf(teams: readonly Schemas['Team'][]): Schemas['Warning'][] {
  const warnings: Schemas['Warning'][] = [];
  for (const team of teams) {
    const e = team.evaluation;
    const add = (kind: Schemas['Warning']['kind'], params: Record<string, unknown>) =>
      warnings.push({ teamId: team.id, teamNumber: team.number, kind, params });
    if (e.sizeStatus !== 'ok') add('size', { size: e.size, sizeStatus: e.sizeStatus });
    const skills = e.skills.filter((s) => s.status !== 'covered');
    if (skills.length > 0)
      add('required_skill', { skills: skills.map((s) => ({ name: s.name, status: s.status })) });
    if (e.experience.status === 'not_met') add('experience', {});
    if (e.roles.status === 'not_met')
      add('preferred_roles', { roles: e.roles.items.filter((r) => !r.met).map((r) => r.name) });
    if (e.sharedHours.status === 'not_met')
      add('shared_hours', { hours: e.sharedHours.hours, minimum: e.sharedHours.minimum });
  }
  return warnings;
}

/** REQ-63: who is in no team. In two teams / not on the class list: see the note above. */
export function blockingOf(config: Schemas['Configuration']): Schemas['BlockingProblem'][] {
  return config.unplacedEntries.map((m) => ({
    kind: 'unplaced',
    entryId: m.entryId,
    email: m.email,
    fullName: m.fullName,
  }));
}

export function publicationCheck(projectId: string): Schemas['PublicationCheck'] | null {
  const config = db.configurations[projectId];
  if (!config) return null;
  const blocking = blockingOf(config);
  return {
    revision: config.revision,
    canPublish: blocking.length === 0,
    blocking,
    warnings: warningsOf(config.teams),
    teams: config.teams,
    summary: config.summary,
  };
}

function setPublished(projectId: string, publishedAt: string) {
  const detail = db.projectDetails[projectId];
  if (detail) {
    detail.state = 'published';
    detail.publishedAt = publishedAt;
  }
  const item = db.projects.find((p) => p.id === projectId);
  if (item) {
    item.state = 'published';
    item.teamsPublished = true;
  }
}

export const publicationHandlers: HttpHandler[] = [
  http.get(api('/projects/:projectId/publication-check'), ({ params }) => {
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    if (!ownProject(id)) return error(404, 'NOT_FOUND');
    const check = publicationCheck(id);
    if (!check) return error(409, 'NO_DRAFT');
    return json<Schemas['PublicationCheck']>(check);
  }),

  http.post(api('/projects/:projectId/publish'), async ({ request, params }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = ownProject(id);
    if (!project) return error(404, 'NOT_FOUND');
    // 6a: already published, or the confirmation was sent twice: the same answer, nothing new.
    if (project.state === 'published' && project.publishedAt)
      return json<Schemas['PublishResult']>({
        projectId: id,
        state: 'published',
        publishedAt: project.publishedAt,
        notificationFailed: false, // nothing new was sent
      });
    const body = (await request.json()) as Partial<Schemas['PublishRequest']>;
    const check = publicationCheck(id);
    if (!check) return error(409, 'NO_DRAFT');
    // 6c: the reviewed draft changed (D34 revisions).
    if (body.baseRevision !== check.revision) return error(409, 'STALE_REVISION');
    if (!check.canPublish) return error(409, 'PUBLICATION_BLOCKED');
    if (check.warnings.length > 0 && body.acknowledgeWarnings !== true)
      return error(409, 'WARNINGS_NOT_ACKNOWLEDGED');

    const publishedAt = new Date().toISOString();
    setPublished(id, publishedAt);
    const config = db.configurations[id];
    config.kind = 'published';
    // D32: the publication is saved first; if the notification batch fails it stays published.
    if (db.failNotifications)
      return json<Schemas['PublishResult']>({
        projectId: id,
        state: 'published',
        publishedAt,
        notificationFailed: true,
      });
    // REQ-65: every student on the class list gets "teams published" with their team number.
    for (const team of config.teams) {
      for (const member of team.members) {
        const notificationId = nextId();
        db.notifications.push({
          id: notificationId,
          type: 'teams_published',
          projectId: id,
          payload: { projectTitle: project.title, teamNumber: team.number },
          createdAt: publishedAt,
          readAt: null,
        });
        db.notificationRecipients[notificationId] = member.email.toLowerCase();
      }
    }
    return json<Schemas['PublishResult']>({
      projectId: id,
      state: 'published',
      publishedAt,
      notificationFailed: false,
    });
  }),
];
