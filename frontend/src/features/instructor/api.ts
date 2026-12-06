import { useQuery } from '@tanstack/react-query';
import { client, unwrap, type Schemas } from '../../api';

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
