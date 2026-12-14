import { useQuery } from '@tanstack/react-query';
import { client, unwrap, type Schemas } from '../../api';

export type StudentProjectItem = Schemas['StudentProjectListItem'];

/** GET /projects as a student: Home and the app's sidebar share this cache entry. */
export const studentProjectsKey = ['projects', 'student'] as const;

export const fetchStudentProjects = () =>
  unwrap(client.GET('/projects')) as Promise<StudentProjectItem[]>;

/** Home and the Projects list: both show their own error with Try again (USE-5). */
export function useStudentProjects() {
  return useQuery({
    queryKey: studentProjectsKey,
    queryFn: fetchStudentProjects,
    meta: { silent: true },
  });
}
