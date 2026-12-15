import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppProviders } from '../../app/providers';
import { createQueryClient } from '../../app/queryClient';
import { RequireAuth } from '../../app/RequireAuth';
import { resetMockDb, type MockRole } from '../../mocks/db';
import { FindTeammatesPage } from './FindTeammatesPage';
import { HomePage } from './HomePage';
import { MyTeamPage } from './MyTeamPage';
import { ProfilePage } from './ProfilePage';
import { ProjectsPage } from './ProjectsPage';
import { RequirementsPage } from './RequirementsPage';

/**
 * Tests only: the student pages behind the real RequireAuth, against the mock server.
 * (Until Safa's router uses these pages, renderApp still shows the placeholders.)
 */
export function renderStudent(
  path: string,
  { role = 'student', setup }: { role?: MockRole; setup?: () => void } = {},
) {
  resetMockDb(role);
  setup?.(); // e.g. put a saved profile in the fresh mock data
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
  const router = createMemoryRouter(
    [
      { path: 'login', element: <p>login page</p> },
      {
        element: <RequireAuth />,
        children: [
          { path: 'student', element: <HomePage /> },
          { path: 'student/profile', element: <ProfilePage /> },
          { path: 'student/projects', element: <ProjectsPage /> },
          { path: 'student/projects/:id/teammates', element: <FindTeammatesPage /> },
          { path: 'student/projects/:id/team', element: <MyTeamPage /> },
          { path: 'student/projects/:id/requirements', element: <RequirementsPage /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const view = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...view, router };
}
