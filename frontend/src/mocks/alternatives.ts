import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { db, nextId } from './db';
import { setState, sizeSuggestions, teamSizePossible } from './generation';
import { evaluateTeam, summarize } from './teams';

type Schemas = components['schemas'];

// Mock answers for Compare Alternative Configurations (SRS 3.2, REQ-51 – 54; Figma frame 25):
// POST alternative-runs (a run polled like Generate Teams), GET alternatives, GET one alternative
// and POST select, as in docs/api/openapi.yaml. The draft is never touched until a select.
//
// Test values:
//   the alternatives are the draft's students dealt into the same number of teams in another order;
//   a draft with a single team has no different alternative: the run fails NO_ALTERNATIVE_FOUND (REQ-54).

const api = (path: string) => `*/api/v1${path}`;

function json<T extends Record<string, unknown>>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

function error(status: number, code: Schemas['ErrorCode'], details?: Record<string, unknown>) {
  return json<Schemas['Error']>({ error: { code, ...(details && { details }) } }, status);
}

const missingCsrfHeader = (request: Request) => request.headers.get('X-Requested-With') !== 'fetch';

/** Two configurations with every student of the draft placed once (REQ-51). */
export function buildAlternatives(projectId: string): Schemas['Configuration'][] {
  const project = db.projectDetails[projectId];
  const draft = db.configurations[projectId];
  if (!project || !draft) return [];
  const everyone = [...draft.teams.flatMap((t) => t.members), ...draft.unplacedEntries];
  const teamCount = draft.teams.length;
  return [1, 2].map((option) => {
    const groups: Schemas['TeamMember'][][] = Array.from({ length: teamCount }, () => []);
    // Option 1 deals in reverse order, option 2 in steps of 3: other teams, same students.
    const order =
      option === 1
        ? [...everyone].reverse()
        : everyone.map((_, i) => everyone[(i * 3) % everyone.length]);
    const unique = [...new Map(order.map((m) => [m.entryId, m])).values()];
    for (const m of everyone) if (!unique.includes(m)) unique.push(m);
    unique.forEach((m, i) => groups[i % teamCount].push(m));
    const teams: Schemas['Team'][] = groups.map((members, i) => ({
      id: nextId(),
      number: i + 1,
      members,
      evaluation: evaluateTeam(project, i + 1 + option * 7, members),
    }));
    return {
      configurationId: nextId(),
      kind: 'alternative',
      revision: 1,
      teams,
      summary: summarize(project, teams),
      unplacedEntries: [],
      createdAt: new Date().toISOString(),
    };
  });
}

function instructorProject(request: Request | null, projectId: string) {
  if (request && missingCsrfHeader(request)) return { fail: error(403, 'FORBIDDEN') };
  if (!db.session) return { fail: error(401, 'NOT_AUTHENTICATED') };
  if (db.session.role !== 'instructor') return { fail: error(403, 'FORBIDDEN') };
  const project = db.projectDetails[projectId];
  if (!project) return { fail: error(404, 'NOT_FOUND') };
  return { project };
}

const asSummary = (c: Schemas['Configuration'], kind: 'draft' | 'alternative') => ({
  configurationId: c.configurationId,
  kind,
  summary: c.summary,
});

export const alternativeHandlers: HttpHandler[] = [
  http.post(api('/projects/:projectId/alternative-runs'), ({ request, params }) => {
    const id = String(params.projectId);
    const { fail, project } = instructorProject(request, id);
    if (fail) return fail;
    // REQ-51 and Generate Teams' checks (2a, 2b, 3a, 1a).
    if (project.state === 'published') return error(409, 'PROJECT_PUBLISHED');
    if (project.state === 'generating') return error(409, 'GENERATION_RUNNING');
    const draft = db.configurations[id];
    if (!draft) return error(409, 'NO_DRAFT');
    const students = project.counts.students;
    const { minTeamSize: min, maxTeamSize: max } = project;
    if (!teamSizePossible(students, min, max))
      return error(409, 'TEAM_SIZE_NOT_POSSIBLE', {
        students,
        min,
        max,
        suggestions: sizeSuggestions(students, min, max),
      });
    const runId = nextId();
    const single = draft.teams.length < 2;
    db.runs[runId] = {
      run: {
        id: runId,
        projectId: id,
        kind: 'alternatives',
        status: 'running',
        errorCode: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      },
      pollsLeft: db.runPolls,
      outcome: single ? 'failed' : 'succeeded',
      failCode: single ? 'NO_ALTERNATIVE_FOUND' : undefined,
      previousState: project.state,
      base: { configurationId: draft.configurationId, revision: draft.revision },
    };
    setState(id, 'generating');
    return json<Schemas['RunStarted']>({ runId }, 202);
  }),

  http.get(api('/projects/:projectId/alternatives'), ({ params }) => {
    const id = String(params.projectId);
    const { fail } = instructorProject(null, id);
    if (fail) return fail;
    const draft = db.configurations[id];
    if (!draft) return error(409, 'NO_DRAFT');
    return json<Schemas['Alternatives']>({
      draft: asSummary(draft, 'draft'),
      alternatives: (db.alternatives[id] ?? []).map((c) => asSummary(c, 'alternative')),
    });
  }),

  http.get(api('/projects/:projectId/alternatives/:configId'), ({ params }) => {
    const id = String(params.projectId);
    const { fail } = instructorProject(null, id);
    if (fail) return fail;
    const config = (db.alternatives[id] ?? []).find((c) => c.configurationId === params.configId);
    if (!config) return error(404, 'NOT_FOUND');
    return json<Schemas['Configuration']>(config);
  }),

  http.post(
    api('/projects/:projectId/alternatives/:configId/select'),
    async ({ request, params }) => {
      const id = String(params.projectId);
      const { fail, project } = instructorProject(request, id);
      if (fail) return fail;
      if (project.state === 'published') return error(409, 'PROJECT_PUBLISHED');
      const body = (await request.json()) as Partial<Schemas['SelectAlternativeRequest']>;
      // REQ-53: replaced only after confirmation.
      if (body.confirmReplace !== true)
        return json<Schemas['Error']>(
          { error: { code: 'VALIDATION_ERROR', fields: { confirmReplace: 'REQUIRED' } } },
          422,
        );
      const chosen = (db.alternatives[id] ?? []).find((c) => c.configurationId === params.configId);
      const draft = db.configurations[id];
      if (!chosen || !draft) return error(404, 'NOT_FOUND');
      const next: Schemas['Configuration'] = {
        ...chosen,
        kind: 'draft',
        revision: draft.revision + 1, // D34
        createdAt: new Date().toISOString(),
      };
      db.configurations[id] = next;
      delete db.alternatives[id]; // they were alternatives of the replaced draft
      return json<Schemas['Configuration']>(next);
    },
  ),
];
