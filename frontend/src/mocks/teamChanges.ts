import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { db, nextId } from './db';
import { evaluateTeam, summarize } from './teams';
import { warningsOf } from './publication';

type Schemas = components['schemas'];
type Operation = Schemas['ChangeOperation'];

// Mock answers for Modify Teams (SRS 3.2, REQ-58 – 62; design Figure 4.8): POST teams/changes/preview
// and POST teams/changes, as in docs/api/openapi.yaml. One move, swap or place at a time; the
// preview saves nothing (REQ-60); a save is revision + 1 (D34) and a repeated Idempotency-Key
// returns the first answer (7b). After publication the students of the changed teams get
// team_changed (REQ-61). Statuses are made up but consistent (see mocks/teams.ts).

const api = (path: string) => `*/api/v1${path}`;

function json<T extends Record<string, unknown>>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

function error(status: number, code: Schemas['ErrorCode']): Response {
  return json<Schemas['Error']>({ error: { code } }, status);
}

const missingCsrfHeader = (request: Request) => request.headers.get('X-Requested-With') !== 'fetch';

/** First answer per Idempotency-Key (REL-2). */
const savedByKey = new Map<string, Schemas['SaveChangeResult']>();

interface Applied {
  teams: Schemas['Team'][];
  changedIds: Set<string>;
  unplaced: Schemas['TeamMember'][];
}

/** 4a: null when a student or team is not in the project, or the change is not one change. */
export function applyChange(
  project: Schemas['ProjectInstructorView'],
  config: Schemas['Configuration'],
  op: Operation,
): Applied | null {
  const teamOf = (entryId: string) =>
    config.teams.find((t) => t.members.some((m) => m.entryId === entryId));
  const byId = (teamId: string) => config.teams.find((t) => t.id === teamId);
  const moved = new Map<string, Schemas['TeamMember'][]>(); // teamId -> new members
  let unplaced = config.unplacedEntries;

  if (op.type === 'move' || op.type === 'place') {
    const target = byId(op.toTeamId);
    if (!target) return null;
    if (op.type === 'move') {
      const source = teamOf(op.entryId);
      if (!source || source.id === target.id) return null;
      const student = source.members.find((m) => m.entryId === op.entryId)!;
      moved.set(
        source.id,
        source.members.filter((m) => m.entryId !== op.entryId),
      );
      moved.set(target.id, [...target.members, student]);
    } else {
      const student = config.unplacedEntries.find((m) => m.entryId === op.entryId);
      if (!student || teamOf(op.entryId)) return null;
      unplaced = config.unplacedEntries.filter((m) => m.entryId !== op.entryId);
      moved.set(target.id, [...target.members, student]);
    }
  } else {
    const a = teamOf(op.entryIdA);
    const b = teamOf(op.entryIdB);
    if (!a || !b || a.id === b.id) return null;
    const studentA = a.members.find((m) => m.entryId === op.entryIdA)!;
    const studentB = b.members.find((m) => m.entryId === op.entryIdB)!;
    moved.set(
      a.id,
      a.members.map((m) => (m.entryId === op.entryIdA ? studentB : m)),
    );
    moved.set(
      b.id,
      b.members.map((m) => (m.entryId === op.entryIdB ? studentA : m)),
    );
  }

  const teams = config.teams.map((team) => {
    const members = moved.get(team.id);
    return members
      ? { ...team, members, evaluation: evaluateTeam(project, team.number, members) }
      : team;
  });
  return { teams, changedIds: new Set(moved.keys()), unplaced };
}

function check(request: Request, projectId: string) {
  if (missingCsrfHeader(request)) return { fail: error(403, 'FORBIDDEN') };
  if (!db.session) return { fail: error(401, 'NOT_AUTHENTICATED') };
  if (db.session.role !== 'instructor') return { fail: error(403, 'FORBIDDEN') };
  const project = db.projectDetails[projectId];
  if (!project) return { fail: error(404, 'NOT_FOUND') };
  const config = db.configurations[projectId];
  if (!config) return { fail: error(409, 'NO_DRAFT') };
  return { project, config };
}

export const teamChangeHandlers: HttpHandler[] = [
  http.post(api('/projects/:projectId/teams/changes/preview'), async ({ request, params }) => {
    const { fail, project, config } = check(request, String(params.projectId));
    if (fail) return fail;
    const body = (await request.json()) as Partial<Schemas['PreviewRequest']>;
    if (body.baseRevision !== config.revision) return error(409, 'STALE_REVISION');
    const applied = body.operation && applyChange(project, config, body.operation);
    if (!applied) return error(422, 'INVALID_CHANGE');
    const changedTeams = applied.teams.filter((t) => applied.changedIds.has(t.id));
    return json<Schemas['ChangePreview']>({
      baseRevision: config.revision,
      changedTeams,
      warnings: warningsOf(changedTeams),
      unplacedEntries: applied.unplaced,
    });
  }),

  http.post(api('/projects/:projectId/teams/changes'), async ({ request, params }) => {
    const id = String(params.projectId);
    const { fail, project, config } = check(request, id);
    if (fail) return fail;
    const key = request.headers.get('Idempotency-Key');
    if (!key) return error(422, 'VALIDATION_ERROR');
    const first = savedByKey.get(`${id}:${key}`);
    if (first) return json<Schemas['SaveChangeResult']>(first); // 7b: saved once
    const body = (await request.json()) as Partial<Schemas['SaveChangeRequest']>;
    if (body.baseRevision !== config.revision) return error(409, 'STALE_REVISION');
    const applied = body.operation && applyChange(project, config, body.operation);
    if (!applied) return error(422, 'INVALID_CHANGE');
    const changedTeams = applied.teams.filter((t) => applied.changedIds.has(t.id));
    if (warningsOf(changedTeams).length > 0 && body.acknowledgeWarnings !== true)
      return error(409, 'WARNINGS_NOT_ACKNOWLEDGED');

    config.teams = applied.teams;
    config.unplacedEntries = applied.unplaced;
    config.summary = summarize(project, config.teams);
    config.revision += 1; // D34
    const published = project.state === 'published';
    // D32: the notifications come after the save; if they fail, the change stays saved.
    const notificationFailed = published && db.failNotifications;
    const answer: Schemas['SaveChangeResult'] = {
      ...config,
      kind: published ? 'published' : config.kind,
      notificationFailed,
    };
    savedByKey.set(`${id}:${key}`, answer);

    // REQ-61: after publication, the students of the changed teams are told (after the save).
    if (published && !notificationFailed) {
      const now = new Date().toISOString();
      for (const team of changedTeams) {
        for (const member of team.members) {
          const notificationId = nextId();
          db.notifications.push({
            id: notificationId,
            type: 'team_changed',
            projectId: id,
            payload: { projectTitle: project.title, teamNumber: team.number },
            createdAt: now,
            readAt: null,
          });
          db.notificationRecipients[notificationId] = member.email.toLowerCase();
        }
      }
    }
    return json<Schemas['SaveChangeResult']>(answer);
  }),
];
