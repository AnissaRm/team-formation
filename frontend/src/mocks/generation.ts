import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '../api/schema';
import { db, nextId, type MockRun } from './db';
import { buildAlternatives } from './alternatives';
import { buildConfiguration } from './teams';

type Schemas = components['schemas'];

// Mock answers for Generate Teams (REQ-41 – 50, PERF-2) until the real endpoints (Anissa, PR #50)
// are merged. Behaviour follows docs/api/openapi.yaml (tag Generation) and SDS sequence diagram 1:
// POST answers 202 with a run id at once, GET /generation-runs/{runId} is polled until the run ends.
//
// Test values:
//   a run answers "running" for db.runPolls polls (3 by default), then ends;
//   importance "high" for all four criteria makes the run fail with SOLVER_ERROR;
//   the team-size check uses counts.students of the project (the seeded projects have no entries).

const api = (path: string) => `*/api/v1${path}`;

function json<T extends Record<string, unknown> | unknown[]>(body: T, status = 200): Response {
  return HttpResponse.json(body, { status });
}

function error(
  status: number,
  code: Schemas['ErrorCode'],
  details?: Record<string, unknown>,
): Response {
  return json<Schemas['Error']>({ error: { code, ...(details && { details }) } }, status);
}

const missingCsrfHeader = (request: Request) => request.headers.get('X-Requested-With') !== 'fetch';

/** REQ-43: n students fit in teams of min..max when some number of teams k has k·min ≤ n ≤ k·max. */
export function teamSizePossible(students: number, min: number, max: number): boolean {
  if (students <= 0 || min < 1 || max < min) return false;
  return Math.ceil(students / max) * min <= students;
}

/** D4: up to three ranges close to the chosen one that would work. */
export function sizeSuggestions(students: number, min: number, max: number) {
  const candidates = [
    { min: min - 1, max },
    { min, max: max + 1 },
    { min: min - 1, max: max + 1 },
    { min: min - 2, max },
    { min, max: max + 2 },
  ];
  return candidates
    .filter((r) => r.min >= 1 && teamSizePossible(students, r.min, r.max))
    .slice(0, 3);
}

export function setState(projectId: string, state: Schemas['ProjectState']) {
  const detail = db.projectDetails[projectId];
  if (detail) detail.state = state;
  const item = db.projects.find((p) => p.id === projectId);
  if (item) item.state = state;
}

const now = () => new Date().toISOString();

export const generationHandlers: HttpHandler[] = [
  http.post(api('/projects/:projectId/generation-runs'), async ({ request, params }) => {
    if (missingCsrfHeader(request)) return error(403, 'FORBIDDEN');
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const id = String(params.projectId);
    const project = db.projectDetails[id];
    if (!project) return error(404, 'NOT_FOUND');

    const body = (await request.json()) as Partial<Schemas['GenerationRunRequest']>;
    const levels: Schemas['Importance'][] = ['low', 'normal', 'high'];
    const importance = body.importance;
    if (
      !importance ||
      !(['requiredSkills', 'experience', 'preferredRoles', 'sharedHours'] as const).every((k) =>
        levels.includes(importance[k]),
      )
    ) {
      return json<Schemas['Error']>(
        { error: { code: 'VALIDATION_ERROR', fields: { importance: 'REQUIRED' } } },
        422,
      );
    }

    // The order of the checks in SDS sequence diagram 1.
    if (project.state === 'open' || project.state === 'published')
      return error(409, 'GENERATION_NOT_ALLOWED');
    if (project.state === 'generating') return error(409, 'GENERATION_RUNNING');
    const students = project.counts.students;
    const { minTeamSize: min, maxTeamSize: max } = project;
    if (!teamSizePossible(students, min, max)) {
      return error(409, 'TEAM_SIZE_NOT_POSSIBLE', {
        students,
        min,
        max,
        suggestions: sizeSuggestions(students, min, max),
      });
    }
    if (project.state === 'drafted' && body.confirmReplace !== true)
      return error(409, 'DRAFT_EXISTS');

    const runId = nextId();
    const allHigh = Object.values(importance).every((level) => level === 'high');
    db.runs[runId] = {
      run: {
        id: runId,
        projectId: id,
        kind: 'generate',
        status: 'running',
        errorCode: null,
        startedAt: now(),
        finishedAt: null,
      },
      pollsLeft: db.runPolls,
      outcome: allHigh ? 'failed' : 'succeeded',
      previousState: project.state,
    };
    project.importance = importance; // the importance chosen last is shown next time (REQ-42)
    setState(id, 'generating');
    return json<Schemas['RunStarted']>({ runId }, 202);
  }),

  http.get(api('/generation-runs/:runId'), ({ params }) => {
    if (!db.session) return error(401, 'NOT_AUTHENTICATED');
    if (db.session.role !== 'instructor') return error(403, 'FORBIDDEN');
    const entry = db.runs[String(params.runId)];
    if (!entry) return error(404, 'NOT_FOUND');

    if (entry.run.status === 'running') {
      const changed = entry.pollsLeft === 0 ? draftChanged(entry) : null;
      if (entry.pollsLeft > 0) entry.pollsLeft -= 1;
      else if (changed) {
        // Like the server (#86): alternatives of a draft that changed, went away or was published
        // meanwhile are discarded; the draft as it is now stays.
        entry.run = { ...entry.run, status: 'failed', errorCode: changed, finishedAt: now() };
        const projectId = entry.run.projectId;
        if (db.projectDetails[projectId]?.state === 'generating')
          setState(projectId, changed === 'STALE_REVISION' ? 'drafted' : entry.previousState);
      } else if (entry.outcome === 'succeeded') {
        entry.run = { ...entry.run, status: 'succeeded', finishedAt: now() };
        const projectId = entry.run.projectId;
        if (entry.run.kind === 'alternatives') {
          db.alternatives[projectId] = buildAlternatives(projectId);
        } else {
          db.configurations[projectId] = buildConfiguration(projectId);
          delete db.alternatives[projectId]; // alternatives belong to the draft they came from
        }
        setState(projectId, 'drafted');
      } else {
        // 8b: the settings and any earlier draft stay as they were.
        entry.run = {
          ...entry.run,
          status: 'failed',
          errorCode: entry.failCode ?? 'SOLVER_ERROR',
          finishedAt: now(),
        };
        setState(entry.run.projectId, entry.previousState);
      }
    }
    return json<Schemas['GenerationRun']>(entry.run);
  }),
];

/** Why an alternatives run's options can no longer be kept, or null (generation service, #86). */
function draftChanged(entry: MockRun): Schemas['ErrorCode'] | null {
  if (entry.run.kind !== 'alternatives' || !entry.base) return null;
  const projectId = entry.run.projectId;
  if (db.projectDetails[projectId]?.state === 'published') return 'PROJECT_PUBLISHED';
  const draft = db.configurations[projectId];
  if (!draft) return 'NO_DRAFT';
  const { configurationId, revision } = entry.base;
  return draft.configurationId === configurationId && draft.revision === revision
    ? null
    : 'STALE_REVISION';
}
