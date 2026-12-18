import { useQuery } from '@tanstack/react-query';
import { client, unwrap, unwrapEmpty, type Schemas } from '../../api';

// Server data of the instructor screens. Query keys are shared so a save can refetch them (REL-3).

export const projectsKey = ['projects'] as const;
export const projectKey = (id: string) => ['projects', id] as const;
export const skillsKey = ['skills'] as const;
export const teamRolesKey = ['team-roles'] as const;

/** GET /projects answers the instructor shape for an instructor (contract: oneOf by role). */
export function useInstructorProjects() {
  return useQuery({
    queryKey: projectsKey,
    queryFn: async () =>
      (await unwrap(client.GET('/projects'))) as Schemas['InstructorProjectListItem'][],
  });
}

export function useSkills() {
  return useQuery({ queryKey: skillsKey, queryFn: () => unwrap(client.GET('/skills')) });
}

export function useTeamRoles() {
  return useQuery({ queryKey: teamRolesKey, queryFn: () => unwrap(client.GET('/team-roles')) });
}

/** GET /projects/{id} as its owner sees it. */
export async function fetchInstructorProject(projectId: string) {
  return (await unwrap(
    client.GET('/projects/{projectId}', { params: { path: { projectId } } }),
  )) as Schemas['ProjectInstructorView'];
}

export function addStudents(projectId: string, emails: string[]) {
  return unwrap(
    client.POST('/projects/{projectId}/class-list', {
      params: { path: { projectId } },
      body: { emails },
    }),
  );
}

/** POST .../class-list/csv as multipart/form-data; the browser sets the boundary. */
export function uploadClassListCsv(projectId: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return unwrap(
    client.POST('/projects/{projectId}/class-list/csv', {
      params: { path: { projectId } },
      body: { file: file.name },
      bodySerializer: () => form,
    }),
  );
}

// --- Project page, Edit Project, class list (REQ-31, REQ-38 – 40) ----------------------------

export const classListKey = (id: string) => ['projects', id, 'class-list'] as const;

/**
 * GET /projects/{id} as its owner sees it. With pollEveryMs it is fetched again at that interval
 * while the project is generating (a run started elsewhere, or before a reload).
 */
export function useInstructorProject(projectId: string, pollEveryMs: number | false = false) {
  return useQuery({
    queryKey: projectKey(projectId),
    queryFn: () => fetchInstructorProject(projectId),
    refetchInterval: (query) =>
      pollEveryMs !== false && query.state.data?.state === 'generating' ? pollEveryMs : false,
  });
}

export function useClassList(projectId: string) {
  return useQuery({
    queryKey: classListKey(projectId),
    queryFn: () =>
      unwrap(client.GET('/projects/{projectId}/class-list', { params: { path: { projectId } } })),
  });
}

/** PATCH /projects/{id}: only the fields that changed (contract: ProjectUpdate). */
export function updateProject(projectId: string, body: Schemas['ProjectUpdate']) {
  return unwrap(client.PATCH('/projects/{projectId}', { params: { path: { projectId } }, body }));
}

/** DELETE .../class-list/{entryId}: the student's teammate requests are withdrawn (REQ-40). */
export function removeStudent(projectId: string, entryId: string) {
  return unwrapEmpty(
    client.DELETE('/projects/{projectId}/class-list/{entryId}', {
      params: { path: { projectId, entryId } },
    }),
  );
}

export const studentProfileKey = (projectId: string, entryId: string) =>
  ['projects', projectId, 'class-list', entryId, 'profile'] as const;

/** SEC-3: the full profile of one student on the class list (snapshot after the lock date). */
export function useStudentFullProfile(projectId: string, entryId: string) {
  return useQuery({
    queryKey: studentProfileKey(projectId, entryId),
    queryFn: () =>
      unwrap(
        client.GET('/projects/{projectId}/class-list/{entryId}/profile', {
          params: { path: { projectId, entryId } },
        }),
      ),
  });
}
