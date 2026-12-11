import { client, unwrap, type Schemas } from '../../api';

export type StudentProjectItem = Schemas['StudentProjectListItem'];

/** GET /projects as a student: Home and the app's sidebar share this cache entry. */
export const studentProjectsKey = ['projects', 'student'] as const;

export const fetchStudentProjects = () =>
  unwrap(client.GET('/projects')) as Promise<StudentProjectItem[]>;
